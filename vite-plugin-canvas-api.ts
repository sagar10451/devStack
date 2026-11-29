/**
 * Vite plugin that adds two API endpoints to the dev server:
 * 
 * POST /__save-public-canvas — saves public canvas JSON to the correct folder
 * POST /__publish — commits and pushes to GitHub via deploy key
 * 
 * Only active during development (localhost). Production builds ignore this.
 */

import type { Plugin } from 'vite';
import { writeFileSync, mkdirSync, existsSync, readFileSync } from 'fs';
import { rm } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'path';
import { execSync } from 'child_process';
import { toolbarPreferencesMiddleware } from './server/toolbarPreferences.ts';
import { canvasRecoveryPath, listCanvasRecoveries, readCanvasSnapshot, restoreCanvasRecovery, saveCanvasSnapshot } from './server/canvasSnapshots.ts';
import { CANVAS_REVISION_HEADER } from './src/canvas/canvasSnapshot.ts';

export function canvasApiPlugin(): Plugin {
  return {
    name: 'canvas-api',
    configureServer(server) {
      const canvasRoot = resolve(process.cwd(), 'data', 'canvases');
      const canvasPath = (siteId: unknown, topicSlug: unknown, subtopicSlug: unknown) => {
        if (typeof siteId !== 'string' || typeof topicSlug !== 'string' || typeof subtopicSlug !== 'string' || !subtopicSlug) {
          throw new Error('Invalid canvas path.');
        }
        const path = resolve(canvasRoot, siteId, topicSlug, `${subtopicSlug}.json`);
        const fromRoot = relative(canvasRoot, path);
        if (!fromRoot || isAbsolute(fromRoot) || fromRoot === '..' || fromRoot.startsWith('../') || fromRoot.startsWith('..\\')) {
          throw new Error('Invalid canvas path.');
        }
        return path;
      };
      // Finish saves and resets in request order. Readers see the old snapshot
      // or the new one because a completed write is published with rename.
      let canvasWriteQueue = Promise.resolve();
      const queueCanvasWrite = <T,>(operation: () => Promise<T>) => {
        const result = canvasWriteQueue.then(operation);
        canvasWriteQueue = result.then(() => {}, () => {});
        return result;
      };
      server.middlewares.use('/__toolbar-preferences', toolbarPreferencesMiddleware(join(process.cwd(), 'data', 'toolbar-preferences.json')));
      // ─── Guide presets (global, shared across canvases) ───────────────
      const presetsPath = join(process.cwd(), 'data', 'guide-presets.json');

      server.middlewares.use('/__save-guide-presets', (req, res) => {
        if (req.method !== 'POST') { res.statusCode = 405; res.end('Method not allowed'); return; }
        let body = '';
        req.on('data', (chunk: Buffer) => { body += chunk.toString(); });
        req.on('end', () => {
          try {
            const presets = JSON.parse(body);
            const dir = join(process.cwd(), 'data');
            if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
            writeFileSync(presetsPath, JSON.stringify(presets, null, 2), 'utf-8');
            res.setHeader('Content-Type', 'application/json');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.end(JSON.stringify({ success: true }));
          } catch (err: any) {
            res.statusCode = 500;
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.end(JSON.stringify({ success: false, error: err.message }));
          }
        });
      });

      server.middlewares.use('/__load-guide-presets', (req, res) => {
        if (req.method !== 'GET') { res.statusCode = 405; res.end('Method not allowed'); return; }
        try {
          if (existsSync(presetsPath)) {
            const data = readFileSync(presetsPath, 'utf-8');
            res.setHeader('Content-Type', 'application/json');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.end(data);
          } else {
            res.setHeader('Content-Type', 'application/json');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.end('[]');
          }
        } catch (err: any) {
          res.statusCode = 500;
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.end(JSON.stringify({ error: err.message }));
        }
      });

      // POST /__save-public-canvas
      // Body: { siteId, topicSlug, subtopicSlug, data }
      server.middlewares.use('/__save-public-canvas', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method not allowed');
          return;
        }

        let body = '';
        req.on('data', (chunk: Buffer) => { body += chunk.toString(); });
        req.on('end', () => {
          try {
            const { siteId, topicSlug, subtopicSlug, data } = JSON.parse(body);
            
            // Build the target path
            const dir = join(process.cwd(), 'public', 'notes', siteId, topicSlug, subtopicSlug);
            const filePath = join(dir, 'public-canvas.json');
            
            // Create directory if it doesn't exist
            if (!existsSync(dir)) {
              mkdirSync(dir, { recursive: true });
            }
            
            // Write the file
            writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
            
            res.setHeader('Content-Type', 'application/json');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.end(JSON.stringify({ success: true, path: filePath }));
          } catch (err: any) {
            res.statusCode = 500;
            res.end(JSON.stringify({ success: false, error: err.message }));
          }
        });
      });

      // POST /__publish
      // Commits public canvas changes and pushes to GitHub
      server.middlewares.use('/__publish', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method not allowed');
          return;
        }

        let body = '';
        req.on('data', (chunk: Buffer) => { body += chunk.toString(); });
        req.on('end', () => {
          try {
            const { message } = JSON.parse(body || '{}');
            const commitMsg = message || 'Update public canvas';
            const cwd = process.cwd();
            const sshCmd = 'ssh -i ~/.ssh/godcanvas_key';

            // Stage public/notes changes
            execSync('git add public/notes/', { cwd, stdio: 'pipe' });

            // Check if there are changes to commit
            try {
              execSync('git diff --cached --quiet', { cwd, stdio: 'pipe' });
              // No changes
              res.setHeader('Content-Type', 'application/json');
              res.setHeader('Access-Control-Allow-Origin', '*');
              res.end(JSON.stringify({ success: true, message: 'No changes to publish' }));
              return;
            } catch {
              // There are changes — continue to commit
            }

            // Commit
            execSync(`git commit -m "${commitMsg}"`, { cwd, stdio: 'pipe' });

            // Push
            execSync(`GIT_SSH_COMMAND="${sshCmd}" git push`, { cwd, stdio: 'pipe' });

            res.setHeader('Content-Type', 'application/json');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.end(JSON.stringify({ success: true, message: 'Published successfully' }));
          } catch (err: any) {
            res.statusCode = 500;
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.end(JSON.stringify({ success: false, error: err.message || err.stderr?.toString() }));
          }
        });
      });

      // Handle CORS preflight for all endpoints
      server.middlewares.use((req, res, next) => {
        if (req.method === 'OPTIONS' && (req.url?.startsWith('/__'))) {
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE');
          res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
          res.end();
          return;
        }
        next();
      });

      // ─── Canvas save/load (disk-based, replaces localStorage) ──────────

      // POST /__save-canvas — save lesson canvas JSON to disk
      server.middlewares.use('/__save-canvas', (req, res) => {
        if (req.method !== 'POST') { res.statusCode = 405; res.end('Method not allowed'); return; }
        let body = '';
        req.setEncoding('utf8');
        req.on('data', (chunk: string) => { body += chunk; });
        req.on('end', async () => {
          try {
            const { siteId, topicSlug, subtopicSlug, data, expectedRevision, draftId, conflictDraftId, recoveryAudio } = JSON.parse(body);
            const filePath = canvasPath(siteId, topicSlug, subtopicSlug);
            const target = draftId === undefined ? filePath : canvasRecoveryPath(filePath, draftId);
            const recovery = conflictDraftId === undefined ? undefined : canvasRecoveryPath(filePath, conflictDraftId);
            const result = await queueCanvasWrite(async () => {
              const revision = await saveCanvasSnapshot(target, data, expectedRevision);
              if (revision || !recovery) return { revision };
              if (Array.isArray(recoveryAudio)) {
                const clips = new Map(recoveryAudio);
                for (const step of data.animationSteps) {
                  const clip = clips.get(step.id);
                  if (step.audio && typeof clip === 'string') step.audio.data = clip;
                }
              }
              const draftRevision = await saveCanvasSnapshot(recovery, data, null);
              if (!draftRevision) throw new Error('Could not create a separate recovery draft.');
              return { revision, recoveryId: conflictDraftId, draftRevision, savedRevision: (await readCanvasSnapshot(filePath))?.revision ?? null };
            });
            res.setHeader('Content-Type', 'application/json');
            res.setHeader('Access-Control-Allow-Origin', '*');
            if (!result.revision) {
              console.warn(`[canvas-api] Rejected stale canvas save: ${filePath}`);
              res.statusCode = 409;
              res.end(JSON.stringify({ success: false, ...result }));
              return;
            }
            console.log(`[canvas-api] Saved canvas: ${filePath} (${Math.round(body.length / 1024)}KB)`);
            res.setHeader(CANVAS_REVISION_HEADER, result.revision);
            res.end(JSON.stringify({ success: true }));
          } catch (err: any) {
            console.error(`[canvas-api] Save error:`, err.message);
            res.statusCode = 500;
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.end(JSON.stringify({ success: false, error: err.message }));
          }
        });
      });

      server.middlewares.use('/__canvas-recovery', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        try {
          const params = new URL(req.url || '', 'http://localhost').searchParams;
          const path = canvasPath(params.get('siteId'), params.get('topicSlug'), params.get('subtopicSlug'));
          const id = params.get('id');
          if (req.method === 'GET') {
            if (!id) { res.end(JSON.stringify(await listCanvasRecoveries(path))); return; }
            const draft = await readCanvasSnapshot(canvasRecoveryPath(path, id));
            if (!draft) { res.statusCode = 404; res.end('null'); return; }
            res.setHeader(CANVAS_REVISION_HEADER, draft.revision);
            res.end(draft.contents);
            return;
          }
          if (req.method !== 'POST' || !id) { res.statusCode = 405; res.end('null'); return; }
          req.setEncoding('utf8');
          let body = '';
          for await (const chunk of req) body += chunk;
          const { expectedRevision, expectedDraftRevision } = JSON.parse(body);
          const revision = await queueCanvasWrite(() => restoreCanvasRecovery(path, id, expectedRevision, expectedDraftRevision));
          if (!revision) { res.statusCode = 409; res.end('null'); return; }
          res.setHeader(CANVAS_REVISION_HEADER, revision);
          res.end(JSON.stringify({ success: true }));
        } catch (error) {
          res.statusCode = 500;
          res.end(JSON.stringify({ error: (error as Error).message }));
        }
      });

      // GET /__load-canvas?siteId=...&topicSlug=...&subtopicSlug=...
      server.middlewares.use('/__load-canvas', async (req, res) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') { res.statusCode = 405; res.end('Method not allowed'); return; }
        try {
          const url = new URL(req.url || '', 'http://localhost');
          const siteId = url.searchParams.get('siteId') || '';
          const topicSlug = url.searchParams.get('topicSlug') || '';
          const subtopicSlug = url.searchParams.get('subtopicSlug') || '';
          const filePath = join(process.cwd(), 'data', 'canvases', siteId, topicSlug, `${subtopicSlug}.json`);
          const snapshot = await readCanvasSnapshot(filePath);
          res.setHeader('Content-Type', 'application/json');
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.setHeader('Cache-Control', 'no-store');
          if (snapshot) res.setHeader(CANVAS_REVISION_HEADER, snapshot.revision);
          res.end(req.method === 'HEAD' ? undefined : snapshot?.contents ?? 'null');
        } catch (err: any) {
          res.statusCode = 500;
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.end(JSON.stringify({ error: err.message }));
        }
      });

      // DELETE /__delete-canvas — delete one topic's canvas file
      server.middlewares.use('/__delete-canvas', (req, res) => {
        if (req.method !== 'DELETE') { res.statusCode = 405; res.end('Method not allowed'); return; }
        let body = '';
        req.on('data', (chunk: Buffer) => { body += chunk.toString(); });
        req.on('end', async () => {
          try {
            const { siteId, topicSlug, subtopicSlug } = JSON.parse(body);
            const filePath = join(process.cwd(), 'data', 'canvases', siteId, topicSlug, `${subtopicSlug}.json`);
            // Also delete public canvas file
            const publicPath = join(process.cwd(), 'data', 'canvases', siteId, topicSlug, `${subtopicSlug}-public.json`);
            await queueCanvasWrite(async () => {
              await rm(filePath, { force: true });
              await rm(`${filePath}.previous`, { force: true });
              await rm(publicPath, { force: true });
            });
            res.setHeader('Content-Type', 'application/json');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.end(JSON.stringify({ success: true }));
          } catch (err: any) {
            res.statusCode = 500;
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.end(JSON.stringify({ success: false, error: err.message }));
          }
        });
      });

      // DELETE /__delete-all-canvases — delete all canvas files
      server.middlewares.use('/__delete-all-canvases', async (req, res) => {
        if (req.method !== 'DELETE') { res.statusCode = 405; res.end('Method not allowed'); return; }
        try {
          const canvasDir = join(process.cwd(), 'data', 'canvases');
          await queueCanvasWrite(() => rm(canvasDir, { recursive: true, force: true }));
          res.setHeader('Content-Type', 'application/json');
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.end(JSON.stringify({ success: true }));
        } catch (err: any) {
          res.statusCode = 500;
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.end(JSON.stringify({ success: false, error: err.message }));
        }
      });

      // ─── Public canvas save/load (disk-based) ──────────────────────────

      // POST /__save-public-canvas-disk — save public markdown canvas to disk
      server.middlewares.use('/__save-public-canvas-disk', (req, res) => {
        if (req.method !== 'POST') { res.statusCode = 405; res.end('Method not allowed'); return; }
        let body = '';
        req.on('data', (chunk: Buffer) => { body += chunk.toString(); });
        req.on('end', () => {
          try {
            const { siteId, topicSlug, subtopicSlug, data } = JSON.parse(body);
            const dir = join(process.cwd(), 'data', 'canvases', siteId, topicSlug);
            if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
            const filePath = join(dir, `${subtopicSlug}-public.json`);
            writeFileSync(filePath, JSON.stringify(data), 'utf-8');
            res.setHeader('Content-Type', 'application/json');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.end(JSON.stringify({ success: true }));
          } catch (err: any) {
            res.statusCode = 500;
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.end(JSON.stringify({ success: false, error: err.message }));
          }
        });
      });

      // GET /__load-public-canvas?siteId=...&topicSlug=...&subtopicSlug=...
      server.middlewares.use('/__load-public-canvas', (req, res) => {
        if (req.method !== 'GET') { res.statusCode = 405; res.end('Method not allowed'); return; }
        try {
          const url = new URL(req.url || '', 'http://localhost');
          const siteId = url.searchParams.get('siteId') || '';
          const topicSlug = url.searchParams.get('topicSlug') || '';
          const subtopicSlug = url.searchParams.get('subtopicSlug') || '';
          const filePath = join(process.cwd(), 'data', 'canvases', siteId, topicSlug, `${subtopicSlug}-public.json`);
          if (existsSync(filePath)) {
            const content = readFileSync(filePath, 'utf-8');
            res.setHeader('Content-Type', 'application/json');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.end(content);
          } else {
            res.setHeader('Content-Type', 'application/json');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.end(JSON.stringify(null));
          }
        } catch (err: any) {
          res.statusCode = 500;
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.end(JSON.stringify({ error: err.message }));
        }
      });

      // POST /__save-grid-config — updates gridConfig.ts with new column value
      server.middlewares.use('/__save-grid-config', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method not allowed');
          return;
        }

        let body = '';
        req.on('data', (chunk: Buffer) => { body += chunk.toString(); });
        req.on('end', () => {
          try {
            const { path: pagePath, columns } = JSON.parse(body);
            const configFile = join(process.cwd(), 'src', 'data', 'gridConfig.ts');
            let content = readFileSync(configFile, 'utf-8');

            // Check if path already exists in gridColumns
            const pathEscaped = pagePath.replace(/'/g, "\\'");
            const regex = new RegExp(`'${pathEscaped}':\\s*\\d+`);

            if (regex.test(content)) {
              // Update existing entry
              content = content.replace(regex, `'${pathEscaped}': ${columns}`);
            } else {
              // Add new entry before the closing };
              content = content.replace(
                /(\n};)/,
                `\n  '${pathEscaped}': ${columns},$1`
              );
            }

            writeFileSync(configFile, content, 'utf-8');

            res.setHeader('Content-Type', 'application/json');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.end(JSON.stringify({ success: true }));
          } catch (err: any) {
            res.statusCode = 500;
            res.end(JSON.stringify({ success: false, error: err.message }));
          }
        });
      });

      // POST /__save-label-config — updates gridConfig.ts with new count label value
      server.middlewares.use('/__save-label-config', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method not allowed');
          return;
        }

        let body = '';
        req.on('data', (chunk: Buffer) => { body += chunk.toString(); });
        req.on('end', () => {
          try {
            const { path: pagePath, label } = JSON.parse(body);
            const configFile = join(process.cwd(), 'src', 'data', 'gridConfig.ts');
            let content = readFileSync(configFile, 'utf-8');

            // Check if path already exists in countLabels
            const pathEscaped = pagePath.replace(/'/g, "\\'");
            const labelEscaped = label.replace(/'/g, "\\'");
            const regex = new RegExp(`'${pathEscaped}':\\s*'[^']*'`);

            if (regex.test(content)) {
              // Update existing entry
              content = content.replace(regex, `'${pathEscaped}': '${labelEscaped}'`);
            } else {
              // Add new entry before the closing }; of countLabels
              // Find the countLabels block's closing };
              const countLabelsEnd = content.lastIndexOf('};');
              if (countLabelsEnd !== -1) {
                content = content.slice(0, countLabelsEnd) + `  '${pathEscaped}': '${labelEscaped}',\n` + content.slice(countLabelsEnd);
              }
            }

            writeFileSync(configFile, content, 'utf-8');

            res.setHeader('Content-Type', 'application/json');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.end(JSON.stringify({ success: true }));
          } catch (err: any) {
            res.statusCode = 500;
            res.end(JSON.stringify({ success: false, error: err.message }));
          }
        });
      });

      // ─── Global audio file save/load ───────────────────────────────────

      // POST /__save-audio — save audio file to disk (binary, not base64)
      server.middlewares.use('/__save-audio', (req, res) => {
        if (req.method !== 'POST') { res.statusCode = 405; res.end('Method not allowed'); return; }
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => { chunks.push(chunk); });
        req.on('end', () => {
          try {
            const url = new URL(req.url || '', 'http://localhost');
            const siteId = url.searchParams.get('siteId') || '';
            const topicSlug = url.searchParams.get('topicSlug') || '';
            const subtopicSlug = url.searchParams.get('subtopicSlug') || '';
            const fileName = url.searchParams.get('fileName') || 'audio.mp3';
            const dir = join(process.cwd(), 'data', 'audio', siteId, topicSlug);
            if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
            const filePath = join(dir, `${subtopicSlug}-${fileName}`);
            writeFileSync(filePath, Buffer.concat(chunks));
            console.log(`[canvas-api] Saved audio: ${filePath} (${Math.round(Buffer.concat(chunks).length / 1024)}KB)`);
            res.setHeader('Content-Type', 'application/json');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.end(JSON.stringify({ success: true, fileName: `${subtopicSlug}-${fileName}` }));
          } catch (err: any) {
            console.error(`[canvas-api] Audio save error:`, err.message);
            res.statusCode = 500;
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.end(JSON.stringify({ success: false, error: err.message }));
          }
        });
      });

      // GET /__load-audio?siteId=...&topicSlug=...&fileName=...
      server.middlewares.use('/__load-audio', (req, res) => {
        if (req.method !== 'GET') { res.statusCode = 405; res.end('Method not allowed'); return; }
        try {
          const url = new URL(req.url || '', 'http://localhost');
          const siteId = url.searchParams.get('siteId') || '';
          const topicSlug = url.searchParams.get('topicSlug') || '';
          const fileName = url.searchParams.get('fileName') || '';
          const filePath = join(process.cwd(), 'data', 'audio', siteId, topicSlug, fileName);
          if (existsSync(filePath)) {
            const data = readFileSync(filePath);
            const ext = fileName.split('.').pop()?.toLowerCase() || 'mp3';
            const mimeMap: Record<string, string> = { mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac' };
            res.setHeader('Content-Type', mimeMap[ext] || 'audio/mpeg');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Content-Length', data.length.toString());
            res.end(data);
          } else {
            res.statusCode = 404;
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.end('Not found');
          }
        } catch (err: any) {
          res.statusCode = 500;
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.end(err.message);
        }
      });

      // POST /__upload-image — save image file to disk
      server.middlewares.use('/__upload-image', (req, res) => {
        if (req.method !== 'POST') { res.statusCode = 405; res.end('Method not allowed'); return; }
        try {
          const url = new URL(req.url || '', 'http://localhost');
          const siteId = url.searchParams.get('siteId') || '';
          const topicSlug = url.searchParams.get('topicSlug') || '';
          const subtopicSlug = url.searchParams.get('subtopicSlug') || '';
          const fileName = url.searchParams.get('fileName') || `img-${Date.now()}.png`;
          const dir = join(process.cwd(), 'data', 'images', siteId, topicSlug, subtopicSlug);
          if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
          const chunks: Buffer[] = [];
          req.on('data', (chunk: Buffer) => chunks.push(chunk));
          req.on('end', () => {
            const buffer = Buffer.concat(chunks);
            const filePath = join(dir, fileName);
            writeFileSync(filePath, buffer);
            console.log(`[canvas-api] Saved image: ${filePath} (${Math.round(buffer.length / 1024)}KB)`);
            res.setHeader('Content-Type', 'application/json');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.end(JSON.stringify({ success: true, fileName }));
          });
        } catch (err: any) {
          res.statusCode = 500;
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.end(JSON.stringify({ success: false, error: err.message }));
        }
      });

      // GET /__load-image?siteId=...&topicSlug=...&subtopicSlug=...&fileName=...
      server.middlewares.use('/__load-image', (req, res) => {
        if (req.method !== 'GET') { res.statusCode = 405; res.end('Method not allowed'); return; }
        try {
          const url = new URL(req.url || '', 'http://localhost');
          const siteId = url.searchParams.get('siteId') || '';
          const topicSlug = url.searchParams.get('topicSlug') || '';
          const subtopicSlug = url.searchParams.get('subtopicSlug') || '';
          const fileName = url.searchParams.get('fileName') || '';
          const filePath = join(process.cwd(), 'data', 'images', siteId, topicSlug, subtopicSlug, fileName);
          if (existsSync(filePath)) {
            const data = readFileSync(filePath);
            const ext = fileName.split('.').pop()?.toLowerCase() || 'png';
            const mimeMap: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' };
            res.setHeader('Content-Type', mimeMap[ext] || 'image/png');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Cache-Control', 'no-cache');
            res.setHeader('Content-Length', data.length.toString());
            res.end(data);
          } else {
            res.statusCode = 404;
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.end('Not found');
          }
        } catch (err: any) {
          res.statusCode = 500;
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.end(err.message);
        }
      });
    },
  };
}
