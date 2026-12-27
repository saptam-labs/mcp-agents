// Shared Node host pieces. build.mjs injects this into every server bundle
// that needs a filesystem or durable state, so the store and the state
// directory are written once. Expects fs, nodePath and os to be imported by
// the bundle.

function expandHome(target) {
  const text = String(target);
  if (text === '~') return os.homedir();
  if (text.startsWith('~/')) return nodePath.join(os.homedir(), text.slice(2));
  return nodePath.resolve(text);
}

// --state DIR, then <NAME>_STATE, then ~/.<name>
function resolveStateDir(serverName) {
  const args = process.argv.slice(2);
  const inline = args.find((arg) => arg.startsWith('--state='));
  const flagIndex = args.indexOf('--state');
  const fromFlag = flagIndex !== -1 ? args[flagIndex + 1] : null;
  const envName = serverName.toUpperCase().replace(/[^A-Z0-9]+/g, '_') + '_STATE';
  const chosen = (inline ? inline.slice('--state='.length) : null) || fromFlag || process.env[envName] || nodePath.join(os.homedir(), '.' + serverName);
  return expandHome(chosen);
}

// One JSON file, written atomically, one write at a time.
function createStore(stateFile) {
  let cache = null;
  let writeChain = Promise.resolve();

  function load() {
    if (cache) return cache;
    try {
      const parsed = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      cache = parsed && typeof parsed === 'object' ? parsed : {};
    } catch (err) {
      cache = {};
    }
    return cache;
  }

  function persist() {
    const snapshot = JSON.stringify(cache, null, 2);
    writeChain = writeChain.then(() => {
      fs.mkdirSync(nodePath.dirname(stateFile), { recursive: true });
      const temp = stateFile + '.' + process.pid + '.tmp';
      fs.writeFileSync(temp, snapshot, { mode: 0o600 });
      fs.chmodSync(temp, 0o600);
      fs.renameSync(temp, stateFile);
    }, () => {});
    return writeChain;
  }

  return {
    get: async (keys) => {
      const state = load();
      const wanted = Array.isArray(keys) ? keys : [keys];
      const out = {};
      wanted.forEach((key) => {
        if (state[key] !== undefined) out[key] = JSON.parse(JSON.stringify(state[key]));
      });
      return out;
    },
    set: async (values) => {
      const state = load();
      Object.keys(values || {}).forEach((key) => {
        state[key] = JSON.parse(JSON.stringify(values[key]));
      });
      await persist();
    },
    remove: async (keys) => {
      const state = load();
      const wanted = Array.isArray(keys) ? keys : [keys];
      wanted.forEach((key) => { delete state[key]; });
      await persist();
    }
  };
}

function createFiles() {
  return {
    stat: async (target) => {
      const full = expandHome(target);
      const info = fs.statSync(full);
      return { path: full, size: info.size, modified: info.mtimeMs, isFile: info.isFile() };
    },
    read: async (target) => fs.readFileSync(expandHome(target), 'utf8'),
    write: async ({ path: target, data }) => {
      const full = expandHome(target);
      fs.mkdirSync(nodePath.dirname(full), { recursive: true });
      fs.writeFileSync(full, data, 'utf8');
      return { path: full };
    }
  };
}
