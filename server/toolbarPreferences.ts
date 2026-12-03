import { existsSync, readFileSync, mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';

interface Preferences { version: 2; hiddenTools: string[] }
interface LessonPreferences { version: 1; lessons: Record<string, string[]> }
const legacySeedKey = JSON.stringify(['flowchart-notes', 'class-10/english/first-flight-prose', 'nelson-mandela']);

function isPreferenceId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-z][a-z0-9_-]*$/.test(id);
}

function validateHiddenTools(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 200 || value.some(id => !isPreferenceId(id))) throw new Error('Invalid toolbar choices.');
  return [...new Set(value)];
}

function loadToolbarPreferences(path: string): string[] {
  if (!existsSync(path)) return [];
  const data = JSON.parse(readFileSync(path, 'utf8')) as Preferences | LessonPreferences | null;
  if (data?.version === 2) return validateHiddenTools(data.hiddenTools);
  if (data?.version === 1 && data.lessons && typeof data.lessons === 'object' && !Array.isArray(data.lessons)) {
    return validateHiddenTools(data.lessons[legacySeedKey] ?? []);
  }
  throw new Error('Invalid toolbar preferences file.');
}

function saveToolbarPreference(path: string, id: unknown, enabled: unknown): string[] {
  if (!isPreferenceId(id) || typeof enabled !== 'boolean') throw new Error('Invalid toolbar choice.');
  // Apply one checkbox change to the latest file, preserving edits from other tabs.
  const choices = new Set(loadToolbarPreferences(path));
  if (enabled) choices.add(id);
  else choices.delete(id);
  const data: Preferences = { version: 2, hiddenTools: validateHiddenTools([...choices]) };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify(data, null, 2) + '\n');
  renameSync(`${path}.tmp`, path);
  return data.hiddenTools;
}

export function toolbarPreferencesMiddleware(path: string) {
  return (req: IncomingMessage, res: ServerResponse) => {
    const reply = (status: number, data: unknown) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify(data));
    };
    if (req.method === 'GET') {
      try {
        reply(200, { hiddenTools: loadToolbarPreferences(path) });
      } catch (error) { reply(400, { error: (error as Error).message }); }
      return;
    }
    if (req.method !== 'POST') { reply(405, { error: 'Method not allowed.' }); return; }
    let body = '';
    req.on('data', (chunk: Buffer) => { body += chunk.toString(); });
    req.on('end', () => {
      try {
        const { id, enabled } = JSON.parse(body);
        reply(200, { hiddenTools: saveToolbarPreference(path, id, enabled) });
      } catch (error) { reply(400, { error: (error as Error).message }); }
    });
  };
}
