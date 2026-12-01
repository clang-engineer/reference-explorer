import { mount } from './ui/explorer.js';

const observed = ['src', 'default-view', 'rankings-src', 'popularity-policy'];

export class ReferenceExplorerElement extends HTMLElement {
  static get observedAttributes() { return observed; }

  connectedCallback() {
    this.#mount();
  }

  disconnectedCallback() {
    this.#api?.destroy();
    this.#api = null;
  }

  attributeChangedCallback() {
    if (!this.isConnected) return;
    this.#api?.destroy();
    this.#api = null;
    this.#mount();
  }

  #api = null;

  #mount() {
    if (this.#api) return;
    let popularityPolicy = {};
    try { popularityPolicy = JSON.parse(this.getAttribute('popularity-policy') || '{}'); } catch { /* Optional configuration. */ }
    this.#api = mount(this, {
      catalogUrl: this.getAttribute('src'),
      rankingsUrl: this.getAttribute('rankings-src'),
      popularityPolicy: popularityPolicy || {},
      defaultView: this.getAttribute('default-view') || undefined,
    });
  }
}

if (!customElements.get('reference-explorer')) {
  customElements.define('reference-explorer', ReferenceExplorerElement);
}
