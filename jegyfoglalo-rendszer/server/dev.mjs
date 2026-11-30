import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const apiPath = fileURLToPath(new URL('./api.mjs', import.meta.url));
const angularCliPath = fileURLToPath(
  new URL('../node_modules/@angular/cli/bin/ng.js', import.meta.url),
);
const apiPort = Number(process.env.PORT ?? 3000);
let api;
let frontend;
let shuttingDown = false;

function stop(code) {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  process.exitCode = code;
  for (const child of [api, frontend]) {
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill();
    }
  }
}

async function apiIsAlreadyRunning() {
  try {
    const response = await fetch(`http://127.0.0.1:${apiPort}/api/health`);
    return response.ok;
  } catch {
    console.log(`Az API nem érhető el a(z) ${apiPort} porton; elindítom a helyi szervert.`);
    return false;
  }
}

async function waitForApi() {
  let lastError;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (shuttingDown || api.exitCode !== null) {
      throw new Error('Az API-szerver nem tudott elindulni.');
    }
    try {
      const response = await fetch(`http://127.0.0.1:${apiPort}/api/health`);
      if (response.ok) {
        return;
      }
      lastError = new Error(`Az API ${response.status} állapotkóddal válaszolt.`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Az API nem érhető el ${apiPort}-es porton. ${lastError}`);
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

try {
  if (await apiIsAlreadyRunning()) {
    console.log(`Már futó API használata: http://127.0.0.1:${apiPort}`);
  } else {
    api = spawn(process.execPath, [apiPath], { stdio: 'inherit' });
    api.on('error', (error) => {
      console.error('Az API-szerver indítása nem sikerült:', error);
      stop(1);
    });
    api.on('exit', (code) => {
      if (!shuttingDown) {
        console.error(`Az API-szerver leállt (${code ?? 'jelzés'}).`);
        stop(code ?? 1);
      }
    });
    await waitForApi();
    console.log(`API elérhető: http://127.0.0.1:${apiPort}`);
  }
  frontend = spawn(process.execPath, [angularCliPath, 'serve', ...process.argv.slice(2)], {
    stdio: 'inherit',
  });
  frontend.on('error', (error) => {
    console.error('Az Angular fejlesztői szerver indítása nem sikerült:', error);
    stop(1);
  });
  frontend.on('exit', (code) => stop(code ?? 1));
} catch (error) {
  console.error(error);
  stop(1);
}
