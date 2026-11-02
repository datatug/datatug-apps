/** An action the page adds to the project's ⋯ menu, on top of the menu's own. */
export interface ProjectMenuAction {
  readonly text: string;
  readonly handler: () => void;
}
