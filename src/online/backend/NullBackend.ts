// Online disabled (SPEC 15.2: missing VITE_FIREBASE_*, ?online=0, VITE_ONLINE=0): every call → 'disabled'.
import { fail, type Backend, type OnlineStatus, type QueryOpts, type Result } from './Backend';

const disabled = <T>(): Promise<Result<T>> => Promise.resolve(fail('disabled'));

export class NullBackend implements Backend {
  init(): Promise<Result<{ uid: string }>> {
    return disabled();
  }
  onStatus(_cb: (s: OnlineStatus) => void): () => void {
    return () => {};
  }
  serverNow(): number {
    return Date.now();
  }
  get<T>(_path: string): Promise<Result<T | null>> {
    return disabled();
  }
  set(_path: string, _v: unknown): Promise<Result<void>> {
    return disabled();
  }
  update(_path: string, _v: Record<string, unknown>): Promise<Result<void>> {
    return disabled();
  }
  remove(_path: string): Promise<Result<void>> {
    return disabled();
  }
  transaction<T>(_path: string, _fn: (cur: T | null) => T | undefined): Promise<Result<{ committed: boolean; value: T | null }>> {
    return disabled();
  }
  queryOrdered<T>(_path: string, _child: string, _opt: QueryOpts): Promise<Result<Array<[string, T]>>> {
    return disabled();
  }
  subscribe<T>(_path: string, _cb: (v: T | null) => void): () => void {
    return () => {};
  }
  onDisconnect(_path: string, _op: 'remove' | { set: unknown }): Promise<Result<void>> {
    return disabled();
  }
  cancelDisconnect(_path: string): Promise<Result<void>> {
    return disabled();
  }
  goOffline(): void {}
  goOnline(): void {}
}
