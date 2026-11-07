import { ChangeDetectionStrategy, Component } from '@angular/core';
import { IonButton } from '@ionic/angular';
import { NewProjectService } from './new-project.service';
import { DemoCloudCopy } from './demo-cloud-copy';

/** A cloud project copy keeps the source definitions; edited browser database bytes stay in their current browser. */
@Component({
  selector: 'sneat-datatug-copy-to-cloud-button',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [NewProjectService],
  imports: [IonButton],
  template: `<ion-button
      data-testid="project-copy-cloud"
      [disabled]="busy()"
      (click)="copy()"
      >{{ busy() ? 'Verifying source…' : 'Make my own cloud copy' }}</ion-button
    >
    @if (error()) {
      <p role="alert">{{ error() }}</p>
    }`,
})
export class CopyToCloudButtonComponent {
  private readonly cloudCopy = new DemoCloudCopy();
  readonly busy = this.cloudCopy.busy;
  readonly error = this.cloudCopy.error;
  copy(): Promise<void> {
    return this.cloudCopy.copy();
  }
}
