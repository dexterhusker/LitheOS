import type { Settings } from '../../../shared/settingsSchema';

/** Bumped when stored settings need a one-time migration (see migrate() in index.ts). */
export const REVISION = 5;

/** settings.json's text for these settings. */
export const settingsText = (s: Settings): string => `${JSON.stringify({ ...s, revision: REVISION }, null, 2)}\n`;
