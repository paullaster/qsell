/**
 * The readers of outbox events, loaded by the worker before it dispatches. A domain adds its readers by importing its own module here;
 * each names itself with `registerEventHandler`.
 */
export {};
