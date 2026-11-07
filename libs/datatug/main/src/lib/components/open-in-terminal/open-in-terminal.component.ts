import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import {
  IonButton,
  IonCard,
  IonCardContent,
  IonIcon,
  IonItemDivider,
  IonLabel,
  IonSegment,
  IonSegmentButton,
  ToastController,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import { copyOutline, terminalOutline } from 'ionicons/icons';
import { filter, map } from 'rxjs';
import {
  RUN_CLI_INFO_URL,
  TERMINAL_SHELL_STORAGE_KEY,
  TerminalShell,
  detectTerminalShell,
  installedCliCommand,
  isTerminalShell,
  projectPageAddress,
  runCliCommand,
} from './open-in-terminal';

function storedShell(): TerminalShell | undefined {
  try {
    const value = localStorage.getItem(TERMINAL_SHELL_STORAGE_KEY);
    return isTerminalShell(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * "Open in terminal": one command that installs or updates the DataTug CLI and opens the current project page in its
 * terminal UI. It reads the page from the router, so a page just places it (no inputs); it renders nothing on a page
 * that is not a project page.
 */
@Component({
  selector: 'sneat-datatug-open-in-terminal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    IonButton,
    IonCard,
    IonCardContent,
    IonIcon,
    IonItemDivider,
    IonLabel,
    IonSegment,
    IonSegmentButton,
  ],
  template: `
    @if (address()) {
      <ion-card class="open-in-terminal" data-testid="open-in-terminal">
        <ion-item-divider color="light">
          <ion-icon
            slot="start"
            name="terminal-outline"
            color="medium"
            aria-hidden="true"
          />
          <ion-label
            ><h2 class="card-header-title">Open in terminal</h2></ion-label
          >
          <a
            slot="end"
            class="run-cli-info"
            [href]="infoUrl"
            target="_blank"
            rel="noopener"
            data-testid="open-in-terminal-info"
            >What does this script do?<span class="sr-only">
              (opens in a new tab)</span
            ></a
          >
        </ion-item-divider>
        <ion-card-content>
          <ion-segment
            class="shell-tabs"
            aria-label="Your operating system"
            [value]="shell()"
            (ionChange)="choose($event.detail.value)"
            data-testid="open-in-terminal-shell"
          >
            <ion-segment-button value="unix" data-testid="open-in-terminal-unix"
              ><ion-label>macOS / Linux</ion-label></ion-segment-button
            >
            <ion-segment-button
              value="windows"
              data-testid="open-in-terminal-windows"
              ><ion-label>Windows</ion-label></ion-segment-button
            >
          </ion-segment>
          <p class="hint">
            Installs or updates the DataTug CLI if needed, then opens this page
            in its terminal UI.
          </p>
          <div class="command">
            <code data-testid="open-in-terminal-command">{{
              runCommand()
            }}</code>
            <ion-button
              fill="clear"
              size="small"
              aria-label="Copy command"
              data-testid="open-in-terminal-copy"
              (click)="copy(runCommand())"
              ><ion-icon
                slot="icon-only"
                name="copy-outline"
                aria-hidden="true"
            /></ion-button>
          </div>
          <p class="hint installed">Already installed?</p>
          <div class="command">
            <code data-testid="open-in-terminal-installed-command">{{
              installedCommand()
            }}</code>
            <ion-button
              fill="clear"
              size="small"
              aria-label="Copy command for an installed CLI"
              data-testid="open-in-terminal-copy-installed"
              (click)="copy(installedCommand())"
              ><ion-icon
                slot="icon-only"
                name="copy-outline"
                aria-hidden="true"
            /></ion-button>
          </div>
        </ion-card-content>
      </ion-card>
    }
  `,
  styles: `
    ion-card-content {
      padding: 8px 16px 12px;
    }
    .shell-tabs {
      max-width: 320px;
    }
    .hint {
      margin: 8px 0 4px;
      font-size: 0.875em;
      color: var(--ion-color-medium);
    }
    .command {
      display: flex;
      align-items: center;
      gap: 4px;
      padding-inline-start: 8px;
      border-radius: 4px;
      background: var(--ion-color-light);
    }
    .command code {
      flex: 1;
      min-width: 0;
      font-family: var(--ion-font-family-monospace, ui-monospace, monospace);
      font-size: 0.8125em;
      overflow-wrap: anywhere;
      user-select: all;
    }
    .run-cli-info {
      font-size: 0.8125em;
      margin-inline-end: 8px;
    }
    .sr-only {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip: rect(0 0 0 0);
      white-space: nowrap;
    }
  `,
})
export class OpenInTerminalComponent {
  private readonly router = inject(Router);
  private readonly toasts = inject(ToastController);
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map((event) => (event as NavigationEnd).urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );

  protected readonly infoUrl = RUN_CLI_INFO_URL;
  readonly address = computed(() => projectPageAddress(this.url()));
  readonly shell = signal<TerminalShell>(
    storedShell() ??
      detectTerminalShell(
        typeof navigator === 'undefined' ? undefined : navigator,
      ),
  );
  readonly runCommand = computed(() =>
    runCliCommand(this.shell(), this.address() ?? ''),
  );
  readonly installedCommand = computed(() =>
    installedCliCommand(this.shell(), this.address() ?? ''),
  );

  constructor() {
    addIcons({ copyOutline, terminalOutline });
  }

  protected choose(value: unknown): void {
    if (!isTerminalShell(value)) return;
    this.shell.set(value);
    try {
      localStorage.setItem(TERMINAL_SHELL_STORAGE_KEY, value);
    } catch {
      // Storage refused (private mode, quota): the choice still holds for this page.
    }
  }

  protected async copy(command: string): Promise<void> {
    let message = 'Command copied';
    try {
      await navigator.clipboard.writeText(command);
    } catch {
      message = 'Could not copy. Select the command and copy it yourself.';
    }
    const toast = await this.toasts.create({ message, duration: 2000 });
    await toast.present();
  }
}
