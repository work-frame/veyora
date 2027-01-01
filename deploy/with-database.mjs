/**
 * Runs a PostgreSQL tool on the database in DATABASE_URL:
 *
 *   node --env-file=<owner.env> deploy/with-database.mjs psql -c 'SELECT 1'
 *
 * The password goes through the environment, which only the same user can read.
 * As an argument, everyone on the computer could see it while the tool runs.
 */
import { spawn } from 'node:child_process';
import { constants } from 'node:os';
import { pathToFileURL } from 'node:url';

const PARAMETERS = { sslmode: 'PGSSLMODE', sslrootcert: 'PGSSLROOTCERT' };

/** The variables of libpq for an address. Errors never repeat the address. */
export function libpqVariables(address) {
  if (!address || !URL.canParse(address)) throw new Error('DATABASE_URL is missing or not an address.');
  const url = new URL(address);
  if (!/^postgres(ql)?:$/.test(url.protocol)) throw new Error('DATABASE_URL must start with postgresql://');
  // Without one of them, the tools would choose something themselves, such as a database on this computer.
  if (!url.hostname || !url.username || url.pathname.length < 2) throw new Error('DATABASE_URL must name a user, a host and a database.');
  const variables = {
    PGHOST: url.hostname.replace(/^\[|\]$/g, ''),
    PGPORT: url.port || '5432',
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
  };
  for (const [name, value] of url.searchParams) {
    // Ignoring one could mean a weaker connection than the address asks for.
    if (!(name in PARAMETERS)) throw new Error(`DATABASE_URL has a parameter that is not supported here: ${name}`);
    variables[PARAMETERS[name]] = value;
  }
  return variables;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, ...args] = process.argv.slice(2);
  try {
    if (!command) throw new Error('Name a command, such as psql.');
    const { DATABASE_URL, ...rest } = process.env;
    // Nothing that the shell has set may lead elsewhere.
    const clean = Object.fromEntries(Object.entries(rest).filter(([name]) => !name.startsWith('PG')));
    const child = spawn(command, args, { stdio: 'inherit', env: { ...clean, ...libpqVariables(DATABASE_URL), VEYORA_DATABASE_SET: '1' } });
    // Ctrl+C reaches the tool too, which decides what it means.
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
    child.on('error', (err) => { console.error(`${command} could not be started: ${err.code}`); process.exitCode = 127; });
    child.on('exit', (code, signal) => { process.exitCode = code ?? 128 + (constants.signals[signal] ?? 0); });
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
