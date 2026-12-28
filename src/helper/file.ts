import * as path from 'path';
import * as tmp from 'tmp';
import * as vscode from 'vscode';
import { isSftpConfigPath } from '../modules/configDiscovery';


export function isValidFile(uri: vscode.Uri) {
  return uri.scheme === 'file';
}

export function isConfigFile(uri: vscode.Uri) {
  return isSftpConfigPath(uri.fsPath);
}

export function fileDepth(file: string) {
  return path.posix.normalize(file).split('/').length;
}

export function makeTmpFile(option): Promise<string> {
  return new Promise((resolve, reject) => {
    tmp.file({ ...option, discardDescriptor: true }, (err, tmpPath) => {
      if (err) reject(err);

      resolve(tmpPath);
    });
  });
}
