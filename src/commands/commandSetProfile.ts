import * as vscode from 'vscode';
import { COMMAND_SET_PROFILE } from '../constants';
import { showInformationMessage } from '../host';
import app from '../app';
import logger from '../logger';
import { reportError, simplifyPath } from '../helper';
import { getAllFileService } from '../modules/serviceManager';
import { checkCommand } from './abstract/createCommand';

interface ProfileQuickPickItem extends vscode.QuickPickItem {
  value: string | null;
  service: ReturnType<typeof getAllFileService>[number];
}

export default checkCommand({
  id: COMMAND_SET_PROFILE,

  async handleCommand(definedProfile) {
    const items: ProfileQuickPickItem[] = [];

    getAllFileService().forEach(service => {
      const availableProfiles = service.getAvailableProfiles();
      if (availableProfiles.length <= 0) {
        return;
      }

      const serviceLabel = service.name || simplifyPath(service.baseDir);
      const selectedProfile = service.getSelectedProfile();

      availableProfiles.forEach(profile => {
        items.push({
          value: profile,
          service,
          label: selectedProfile === profile ? `${profile} (active)` : profile,
          description: serviceLabel,
        });
      });

      items.push({
        value: null,
        service,
        label: 'UNSET',
        description: `${serviceLabel} (use root config)`,
      });
    });

    if (items.length === 0) {
      showInformationMessage('No Available Profile.');
      return;
    }

    const applyProfile = (item: ProfileQuickPickItem) => {
      item.service.setProfile(item.value);
      logger.info(
        `Set profile for ${item.service.name || item.service.baseDir}: ${
          item.value === null ? 'UNSET' : item.value
        }`
      );

      try {
        item.service.reloadWatcher();
      } catch (error) {
        reportError(error, `reload watcher for ${item.service.name || item.service.baseDir}`);
      }

      if (app.remoteExplorer) {
        app.remoteExplorer.refresh();
      }
      app.state.profile = item.value;
    };

    if (definedProfile !== undefined) {
      const item = items.find(entry => entry.value === definedProfile);
      if (item) {
        applyProfile(item);
      } else {
        app.state.profile = null;
        logger.warn(`try to set a unknown profile "${definedProfile}"`);
      }
      return;
    }

    const selectedItem = await vscode.window.showQuickPick(items, {
      placeHolder: 'select a profile',
    });
    if (selectedItem === undefined) {
      return;
    }

    applyProfile(selectedItem);
  },
});
