import { Component, inject, input } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import {
  IonCard,
  IonIcon,
  IonItemDivider,
  IonLabel,
  IonSegment,
  IonSegmentButton,
} from '@ionic/angular';
import { QueriesMenuComponent } from '../../../queries/queries-menu.component';
import { ProjectMenuTopComponent } from '../project-menu-top/project-menu-top.component';
import { ChatsMenuComponent } from '../../../chat/chats-menu.component';

@Component({
  selector: 'sneat-datatug-project-menu',
  templateUrl: './project-menu.component.html',
  imports: [
    IonCard,
    IonItemDivider,
    IonLabel,
    IonSegment,
    IonSegmentButton,
    IonIcon,
    ProjectMenuTopComponent,
    QueriesMenuComponent,
    ChatsMenuComponent,
    FormsModule,
  ],
})
export class ProjectMenuComponent {
  readonly metadataOnly = input(false);
  /** A menu first opened on the Chat page starts on its chats; anywhere else, on the project menu. */
  public tab: 'project' | 'chats' | 'queries' = /\/chat(?:[/?#]|$)/.test(
    inject(Router, { optional: true })?.url ?? '',
  )
    ? 'chats'
    : 'project';
}
