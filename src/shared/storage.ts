import { browser } from 'wxt/browser';

/**
 * The parts of chrome.storage that Nib uses, as small interfaces so modules
 * can be unit tested with an in-memory area.
 */
export interface KeyValueArea {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface StorageChange {
  oldValue?: unknown;
  newValue?: unknown;
}

export type StorageChangeListener = (
  changes: Record<string, StorageChange>,
  areaName: string,
) => void;

export interface StorageChangeEvent {
  addListener(listener: StorageChangeListener): void;
  removeListener(listener: StorageChangeListener): void;
}

export function localArea(): KeyValueArea {
  return browser.storage.local;
}

/** In memory only, emptied when the browser closes; content scripts can't read it (D-09). */
export function sessionArea(): KeyValueArea {
  return browser.storage.session;
}

export function storageChanges(): StorageChangeEvent {
  return browser.storage.onChanged;
}
