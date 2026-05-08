import fs from 'fs/promises';
import path from 'path';
import simpleGit from 'simple-git';

const backupDir = path.resolve(process.env.BACKUP_DIR || './backups');

export async function ensureBackupRepo() {
  await fs.mkdir(backupDir, { recursive: true });
  const git = simpleGit(backupDir);
  const isRepo = await git.checkIsRepo();
  if (!isRepo) await git.init();
  const remoteUrl = process.env.GIT_REMOTE_URL;
  if (remoteUrl) {
    const remotes = await git.getRemotes(true);
    if (!remotes.find((remote) => remote.name === 'origin')) {
      await git.addRemote('origin', remoteUrl);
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
  const commit = await git.commit(message);
  if (process.env.GIT_REMOTE_URL) {
    await git.push('origin', process.env.GIT_BRANCH || 'main');
  }
  return commit.commit;
}

export async function readBackupFile(relativePath) {
  return fs.readFile(path.join(backupDir, relativePath), 'utf8');
}
