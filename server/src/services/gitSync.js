import fs from 'fs/promises';
import path from 'path';
import simpleGit from 'simple-git';

const backupDir = path.resolve(process.env.BACKUP_DIR || './backups');
const branchName = process.env.GIT_BRANCH || 'main';
const gitBinaryCandidates = [
  'C:\\Program Files\\Git\\cmd\\git.exe',
  'C:\\Program Files\\Git\\bin\\git.exe'
];

async function directoryEntries(target) {
  try {
    return await fs.readdir(target);
  } catch {
    return [];
  }
}

async function gitBinary() {
  for (const candidate of gitBinaryCandidates) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      continue;
    }
  }
  return 'git';
}

async function createGit(baseDir) {
  return simpleGit({
    baseDir,
    binary: await gitBinary(),
    unsafe: {
      allowUnsafeCustomBinary: true
    }
  });
}

export async function ensureBackupRepo() {
  const remoteUrl = process.env.GIT_REMOTE_URL;

  await fs.mkdir(path.dirname(backupDir), { recursive: true });
  const dirExists = await fs.access(backupDir).then(() => true).catch(() => false);
  const initialEntries = dirExists ? await directoryEntries(backupDir) : [];
  const isRepo = dirExists ? await createGit(backupDir).then((git) => git.checkIsRepo()) : false;

  if (!isRepo && remoteUrl && initialEntries.length === 0) {
    const git = await createGit(process.cwd());
    await git.clone(remoteUrl, backupDir, ['--branch', branchName, '--single-branch']);
  } else {
    await fs.mkdir(backupDir, { recursive: true });
  }

  const git = await createGit(backupDir);
  if (!(await git.checkIsRepo())) {
    await git.init();
  }

  if (remoteUrl) {
    const remotes = await git.getRemotes(true);
    const origin = remotes.find((remote) => remote.name === 'origin');
    if (!origin) {
      await git.addRemote('origin', remoteUrl);
    } else if (origin.refs.fetch !== remoteUrl || origin.refs.push !== remoteUrl) {
      await git.remote(['set-url', 'origin', remoteUrl]);
    }

    try {
      await git.fetch('origin', branchName);
      const branches = await git.branchLocal();
      if (branches.all.includes(branchName)) {
        await git.checkout(branchName);
      } else {
        await git.checkout(['-B', branchName, `origin/${branchName}`]);
      }
    } catch {
      const branches = await git.branchLocal();
      if (branches.current !== branchName) {
        if (branches.all.includes(branchName)) await git.checkout(branchName);
        else await git.checkoutLocalBranch(branchName);
      }
    }
  } else {
    const branches = await git.branchLocal();
    if (branches.current !== branchName) {
      if (branches.all.includes(branchName)) await git.checkout(branchName);
      else await git.checkoutLocalBranch(branchName);
    }
  }

  return git;
}

export function configFilePath(device, backupId) {
  const safeName = `${device.name}-${device.ip_address || device.hostname || device.id}`
    .replace(/[^a-z0-9.-]+/gi, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();
  return path.join('devices', safeName, `${backupId}.cfg`);
}

export async function saveBackupFile(relativePath, content) {
  const fullPath = path.join(backupDir, relativePath);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, content, 'utf8');
  return fullPath;
}

export async function pushBackupToGit(relativePath, message) {
  const git = await ensureBackupRepo();
  await git.addConfig('user.name', process.env.GIT_AUTHOR_NAME || 'NetConfig Backup');
  await git.addConfig('user.email', process.env.GIT_AUTHOR_EMAIL || 'netconfig@example.local');
  await git.add(relativePath.replaceAll('\\', '/'));

  const status = await git.status();
  let commitHash = null;
  if (status.files.length > 0) {
    const commit = await git.commit(message);
    commitHash = commit.commit;
  } else {
    const log = await git.log({ maxCount: 1 });
    commitHash = log.latest?.hash || null;
  }

  if (process.env.GIT_REMOTE_URL) {
    await git.push(['-u', 'origin', branchName]);
  }

  return commitHash;
}

export async function readBackupFile(relativePath) {
  return fs.readFile(path.join(backupDir, relativePath), 'utf8');
}
