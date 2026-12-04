const fs = require('fs');
const path = require('path');
const { enabledPlugins, pluginDirsIn } = require('./skills');

// Claude Code's own commands, each with a line on what it does. 1: its
// answer is a panel in the terminal, so the app shows the terminal until the
// panel closes. The others answer in the chat: as text, as the box's reply,
// as a card (/context) or as the app's own buttons (/model, /rewind).
const BUILT_IN = [
  ['add-dir', 'Add a folder it may work in'],
  ['clear', 'Start over with an empty conversation'],
  ['code-review', 'Review the changes or a pull request'],
  ['compact', 'Shrink the conversation to a summary'],
  ['config', 'Open the settings', 1],
  ['context', 'How full the context is'],
  ['doctor', 'Check the Claude Code install', 1],
  ['effort', 'Set how hard it thinks'],
  ['exit', 'Quit Claude in this box'],
  ['export', 'Save or copy the conversation', 1],
  ['feedback', 'Send feedback on Claude Code', 1],
  ['help', 'Help and the shortcuts', 1],
  ['hooks', 'See and edit the hooks', 1],
  ['ide', 'Connect an editor', 1],
  ['init', 'Write a CLAUDE.md for this folder'],
  ['install-github-app', 'Set up Claude on GitHub', 1],
  ['login', 'Sign in', 1],
  ['logout', 'Sign out', 1],
  ['mcp', 'See and manage the MCP servers', 1],
  ['memory', 'Edit the memory files', 1],
  ['model', 'Pick the model'],
  ['output-style', 'Pick how replies are written', 1],
  ['permissions', 'What it may do without asking', 1],
  ['plugin', 'Add and manage plugins', 1],
  ['privacy-settings', 'Privacy settings', 1],
  ['release-notes', 'What changed in Claude Code'],
  ['rename', 'Rename this conversation'],
  ['resume', 'Go back to an earlier conversation', 1],
  ['rewind', 'Go back to an earlier message'],
  ['security-review', 'Check the changes for security problems'],
  ['skills', 'See the skills and turn them on or off', 1],
  ['status', 'Version, model, account and connections', 1],
  ['statusline', 'Set up the status line'],
  ['tasks', 'What runs in the background', 1],
  ['terminal-setup', 'Set up Shift+Enter for new lines', 1],
  ['theme', 'Pick the colours', 1],
  ['usage', 'What this session cost, and the plan usage', 1],
];

const builtIns = () => BUILT_IN.map(([name, desc, panel]) => ({ name, desc, kind: 'built-in', ...(panel ? { panel: true } : {}) }));

function list(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

// One line: the first sentence, at most 140 characters.
function oneLine(s) {
  const t = String(s || '')
    .replace(/\s+/g, ' ')
    .trim();
  const m = /^(.{20,}?[.!?])\s/.exec(t);
  const first = m ? m[1] : t;
  return first.length > 140 ? first.slice(0, 139).trimEnd() + '…' : first;
}

// A skill or command file's name, its one line, and whether he may run it
// with "/": the front matter's name, description and user-invocable, else
// the body's first line.
function readFront(file) {
  let head;
  try {
    head = fs.readFileSync(file, 'utf8').slice(0, 8000);
  } catch {
    return null;
  }
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(head);
  const lines = fm ? fm[1].split(/\r?\n/) : [];
  const get = (k) => {
    const i = lines.findIndex((l) => l.startsWith(k + ':'));
    if (i < 0) return '';
    let v = lines[i].slice(k.length + 1).trim();
    if (!v || /^[|>][-+]?$/.test(v)) {
      const more = [];
      for (let j = i + 1; j < lines.length && (/^\s/.test(lines[j]) || !lines[j].trim()); j++) more.push(lines[j].trim());
      v = more.join(' ');
    }
    return v.replace(/^(["'])([\s\S]*)\1$/, '$2').trim();
  };
  const body = (fm ? head.slice(fm[0].length) : head)
    .split('\n')
    .map((l) => l.replace(/^#+\s*/, '').trim())
    .find(Boolean);
  return { name: get('name'), desc: oneLine(get('description') || body || ''), hidden: /^false$/i.test(get('user-invocable')) };
}

// A folder of skills: a folder with a SKILL.md is one, else its folders are
// looked in, three deep at most.
function addSkills(dir, out, prefix, depth = 0) {
  const own = readFront(path.join(dir, 'SKILL.md'));
  if (own) {
    if (!own.hidden) out.push({ name: prefix + (/^[\w.-]+$/.test(own.name) ? own.name : path.basename(dir)), desc: own.desc, kind: 'skill' });
    return;
  }
  if (depth >= 3) return;
  for (const d of list(dir)) if (d.isDirectory() && !d.name.startsWith('.')) addSkills(path.join(dir, d.name), out, prefix, depth + 1);
}

function addCommands(dir, out, prefix) {
  for (const f of list(dir)) {
    if (!f.isFile() || !f.name.endsWith('.md')) continue;
    const front = readFront(path.join(dir, f.name));
    if (front && !front.hidden) out.push({ name: prefix + f.name.slice(0, -3), desc: front.desc, kind: 'command' });
  }
}

// A plugin's skills and commands, named "plugin:name" as Claude Code lists them.
function addPlugin(root, out) {
  let meta = {};
  try {
    meta = JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin', 'plugin.json'), 'utf8')) || {};
  } catch {}
  const prefix = (typeof meta.name === 'string' && meta.name ? meta.name : path.basename(root)) + ':';
  const paths = (v) => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.filter((p) => typeof p === 'string') : []);
  for (const p of ['skills', ...paths(meta.skills)]) addSkills(path.resolve(root, p), out, prefix);
  for (const p of ['commands', ...paths(meta.commands)]) addCommands(path.resolve(root, p), out, prefix);
}

// What "/" offers in a box: its project's skills and commands, the user's,
// the plugins turned on and the ones it started with, then Claude Code's own.
// A name shows once.
function slashList(claudeHome, cwd, args, known) {
  const out = [];
  const settings = [path.join(claudeHome, 'settings.json')];
  if (cwd) {
    addSkills(path.join(cwd, '.claude', 'skills'), out, '');
    addCommands(path.join(cwd, '.claude', 'commands'), out, '');
    settings.push(path.join(cwd, '.claude', 'settings.json'), path.join(cwd, '.claude', 'settings.local.json'));
  }
  addSkills(path.join(claudeHome, 'skills'), out, '');
  addCommands(path.join(claudeHome, 'commands'), out, '');
  const dirs = [...new Set([...enabledPlugins(claudeHome, settings), ...pluginDirsIn(args, known)])];
  for (const d of dirs) addPlugin(d, out);
  const seen = new Set();
  return [...out, ...builtIns()].filter((c) => !seen.has(c.name) && seen.add(c.name));
}

module.exports = { slashList, builtIns };
