import { EventEmitter } from 'node:events';

/** Tells open consoles and chat pages that a conversation changed. */
export class Bus extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(0);
  }
  changed(conversationId: string) {
    this.emit('conversation', conversationId);
  }
}
