type Listener = (open: boolean) => void;

class OverlayStore {
  private openState = false;
  private readonly listeners = new Set<Listener>();

  getOpen(): boolean {
    return this.openState;
  }

  setOpen(next: boolean): void {
    if (this.openState === next) return;
    this.openState = next;
    for (const listener of this.listeners) {
      listener(this.openState);
    }
  }

  open(): void {
    this.setOpen(true);
  }

  close(): void {
    this.setOpen(false);
  }

  toggle(): void {
    this.setOpen(!this.openState);
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export const overlayStore = new OverlayStore();
