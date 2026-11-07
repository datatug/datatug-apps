import { DOCUMENT } from '@angular/common';
import { Injectable, inject } from '@angular/core';

@Injectable()
export class QueryParamsService {
  private readonly location = inject(DOCUMENT).location;

  public setQueryParameter(
    name: string,
    value: string | number | boolean,
  ): void {
    const url = new URL(this.location.href);
    url.searchParams.set(name, String(value));
    history.replaceState(undefined, document.title, url.href);
  }
}
