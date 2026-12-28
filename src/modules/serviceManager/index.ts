import { Uri, window, ProgressLocation } from 'vscode';
import * as path from 'path';
import app from '../../app';
import logger from '../../logger';
import { simplifyPath, reportError } from '../../helper';
import { getBasePath, normalizePathForTrie } from '../../helper/basePath';
import { UResource, FileService, TransferTask } from '../../core';
import { validateConfig } from '../config';
import watcherService from '../fileWatcher';
import { transferQueueProvider } from '../transferQueue';
import Trie from './trie';

const serviceManager = new Trie<FileService>(
  {},
  {
    delimiter: path.sep,
  }
);

function maskConfig(config) {
  const copy = {};
  const MASK = '******';
  Object.keys(config).forEach(key => {
    const configValue = config[key];
    switch (key) {
      case 'username':
      case 'password':
      case 'passphrase':
        copy[key] = MASK;
        break;
      case 'interactiveAuth':
        if (Array.isArray(configValue)) {
          copy[key] = configValue.map(() => MASK);
        } else {
          copy[key] = configValue;
        }
        break;
      default:
        copy[key] = configValue;
    }
  });
  return copy;
}

let _progressActive = false;
let _totalTransfers = 0;
let _completedTransfers = 0;

function updateProgress() {
  if (_progressActive) {
    return;
  }
  const total = getRunningTransformTasks().length;
  if (total === 0) {
    return;
  }
  _progressActive = true;
  _totalTransfers = total;
  _completedTransfers = 0;
  window.withProgress(
    {
      location: ProgressLocation.Window,
      title: 'SFTP transfers in progress...',
      cancellable: true,
    },
    async progress => {
      return new Promise<void>(resolve => {
        const interval = setInterval(() => {
          const pending = getRunningTransformTasks().length;
          _completedTransfers = _totalTransfers - pending;
          const percent = Math.round((_completedTransfers / _totalTransfers) * 100);
          progress.report({ increment: percent, message: `${_completedTransfers}/${_totalTransfers}` });
          if (pending === 0) {
            clearInterval(interval);
            _progressActive = false;
            resolve();
          }
        }, 500);
      });
    }
  );
}

export function createFileService(config: any, workspace: string, configPath = '') {
  if (config.defaultProfile) {
    app.state.profile = config.defaultProfile;
  }

  const normalizedBasePath = getBasePath(config.context, workspace);
  const service = new FileService(normalizedBasePath, workspace, config, configPath);

  logger.info(`config at ${normalizedBasePath}`, maskConfig(config));

  service.name = config.name;
  service.setConfigValidator(validateConfig);
  service.setWatcherService(watcherService);
  serviceManager.add(normalizedBasePath, service);
  service.beforeTransfer(task => {
    const { localFsPath, transferType } = task;
    app.sftpBarItem.showMsg(
      `${transferType} ${path.basename(localFsPath)}`,
      simplifyPath(localFsPath)
    );
    updateProgress();
    (task as any)._queueId = transferQueueProvider.add(task);
    transferQueueProvider.start((task as any)._queueId);
  });
  service.afterTransfer((error, task) => {
    const { localFsPath, transferType } = task;
    const filename = path.basename(localFsPath);
    const filepath = simplifyPath(localFsPath);
    const queueId = (task as any)._queueId;
    if (queueId) {
      transferQueueProvider.done(queueId, error || undefined);
    }
    if (task.isCancelled()) {
      logger.info(`cancel transfer ${localFsPath}`);
      app.sftpBarItem.showMsg(`cancelled ${filename}`, filepath, 2000 * 2);
    } else if (error) {
      // if ((error as any).reported !== true) {
      reportError(error, `when ${transferType} ${localFsPath}`);
      // }
      app.sftpBarItem.showMsg(`failed ${filename}`, filepath, 2000 * 2);
    } else {
      logger.info(`${transferType} ${localFsPath}`);
      app.sftpBarItem.showMsg(`done ${filename}`, filepath, 2000 * 2);
    }
  });

  return service;
}

export function getFileService(uri: Uri): FileService {
  let fileService;
  if (UResource.isRemote(uri)) {
    const remoteRoot = app.remoteExplorer.findRoot(uri);
    if (remoteRoot) {
      fileService = remoteRoot.explorerContext.fileService;
    }
  } else {
    fileService = serviceManager.findPrefix(normalizePathForTrie(uri.fsPath));
  }

  return fileService;
}

export function disposeFileService(fileService: FileService) {
  serviceManager.remove(fileService.baseDir);
  fileService.dispose();
}

function sameFsPath(left: string, right: string) {
  const normalizedLeft = path.resolve(left);
  const normalizedRight = path.resolve(right);
  return process.platform === 'win32'
    ? normalizedLeft.toLowerCase() === normalizedRight.toLowerCase()
    : normalizedLeft === normalizedRight;
}

export function findFileServicesByConfigPath(configPath: string): FileService[] {
  return getAllFileService().filter(
    service => service.configPath && sameFsPath(service.configPath, configPath)
  );
}

export function disposeFileServicesByConfigPath(configPath: string): void {
  findFileServicesByConfigPath(configPath).forEach(service => disposeFileService(service));
}

export function findAllFileService(predictor: (x: FileService) => boolean): FileService[] {
  if (serviceManager === undefined) {
    return [];
  }

  return getAllFileService().filter(predictor);
}

export function getAllFileService(): FileService[] {
  if (serviceManager === undefined) {
    return [];
  }

  return serviceManager.getAllValues();
}

export function getRunningTransformTasks(): TransferTask[] {
  return getAllFileService().reduce<TransferTask[]>((acc, fileService) => {
    return acc.concat(fileService.getPendingTransferTasks());
  }, []);
}
