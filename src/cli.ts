// Command line: manage profiles without the web editor.
//   import <file.json> [--name <name>] [--slug <slug>] [--region IT]   our format or an Xperience export
//   list                       profiles with their install URL
//   show <slug>                the stored profile (JSON)
//   catalogs <slug>            catalogs served, and the ones disabled (missing keys…)
//   collections <slug> [out]   Nuvio collections file (with folder covers from TMDB)
//   token <slug> [--new]       print (or regenerate) the profile token
//   delete <slug>
//   reset-login                forget the editor account: the next visit opens the setup wizard (prints its code)
//   setup-code                 code asked by the setup wizard, while there is no account
import fs from 'node:fs';
import { cacheDelete } from './cache.ts';
import { openDb } from './db.ts';
import { buildCollections } from './addon/manifest.ts';
import { applyCovers, folderCovers } from './addon/covers.ts';
import { deleteProfile, getProfileBySlug, installUrl, listProfiles, loadProfile, parseProfile, saveProfile, slugify } from './profile/store.ts';
import crypto from 'node:crypto';
import { config } from './config.ts';
import { getAccount, resetAccount, setupCode } from './ui/auth.ts';

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const v = args[i + 1];
  args.splice(i, v && !v.startsWith('--') ? 2 : 1);
  return v && !v.startsWith('--') ? v : '';
};

function need(slug: string | undefined) {
  const p = slug ? getProfileBySlug(slug) : undefined;
  if (!p) {
    console.error(`profile not found: ${slug ?? '(none)'}`);
    process.exit(1);
  }
  return p;
}

openDb();
const name = flag('name');
const slugFlag = flag('slug');
const region = flag('region');
const regen = flag('new') !== undefined;
const [cmd, a1, a2] = args;

switch (cmd) {
  case 'import': {
    if (!a1) throw new Error('usage: import <file.json>');
    const raw = JSON.parse(fs.readFileSync(a1, 'utf8'));
    const profile = parseProfile(raw, { name, region });
    const slug = slugFlag || slugify(name || profile.name);
    const sp = saveProfile(slug, profile);
    cacheDelete(`cat:${slug}:`);
    const lp = loadProfile(sp.token)!;
    console.log(`profile "${slug}" saved: ${lp.catalogs.filter((c) => c.home).length} home rows, ${lp.catalogs.length} catalogs`);
    if (lp.unavailable.length) console.log(`disabled: ${lp.unavailable.length} (run "catalogs ${slug}" for details)`);
    console.log(installUrl(sp.token));
    break;
  }
  case 'list':
    for (const p of listProfiles()) console.log(`${p.slug}\t${p.profile.name}\t${installUrl(p.token)}`);
    break;
  case 'show':
    console.log(JSON.stringify(need(a1).profile, null, 2));
    break;
  case 'catalogs': {
    const lp = loadProfile(need(a1).token)!;
    for (const c of lp.catalogs) console.log(`${c.home ? 'home ' : 'hidden'}\t${c.type}\t${c.id}\t${c.name}\t${c.source.kind}${c.shuffle ? ` shuffle:${c.shuffle}` : ''}`);
    for (const u of lp.unavailable) console.log(`OFF\t${u.type}\t${u.id}\t${u.reason}`);
    break;
  }
  case 'collections': {
    const lp = loadProfile(need(a1).token)!;
    const base = config.baseUrl || `http://localhost:${config.port}`;
    const out = JSON.stringify(applyCovers(buildCollections(lp), await folderCovers(lp).catch(() => ({})), base), null, 2);
    if (a2) fs.writeFileSync(a2, out);
    else console.log(out);
    break;
  }
  case 'token': {
    const p = need(a1);
    const sp = regen ? saveProfile(p.slug, p.profile, crypto.randomBytes(18).toString('base64url')) : p;
    console.log(installUrl(sp.token));
    break;
  }
  case 'delete':
    console.log(deleteProfile(need(a1).slug) ? 'deleted' : 'not found');
    break;
  case 'reset-login':
    resetAccount();
    console.log(`editor account removed: open the editor to create a new one, setup code ${setupCode()}`);
    break;
  case 'setup-code':
    console.log(getAccount() ? 'the editor account exists already' : setupCode());
    break;
  default:
    console.log('commands: import <file> [--name N] [--slug S] [--region XX] | list | show <slug> | catalogs <slug> | collections <slug> [out.json] | token <slug> [--new] | delete <slug> | reset-login | setup-code');
}
