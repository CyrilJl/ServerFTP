'use strict';
// Service système selon la plateforme. Interface commune :
//   status() -> { installed, state }   state : absent | stopped | starting | stopping | running | unknown
//   install({ dataDir, execPath, hostScript, winsw }), uninstall({ dataDir }), control('start'|'stop', dataDir)
//   ownsDataDir(dataDir) : le service installé travaille-t-il sur ce dossier de données ?
//   copyFileZillaConfig (Windows seulement)
const MODULES = { win32: './service-win', linux: './service-linux', darwin: './service-mac' };

const mod = MODULES[process.platform];
if (!mod) {
  module.exports = {
    status: async () => ({ installed: false, state: 'absent' }),
    ownsDataDir: () => false,
    install: async () => { throw new Error(`Service non pris en charge sur ${process.platform}`); },
    uninstall: async () => {},
    control: async () => { throw new Error(`Service non pris en charge sur ${process.platform}`); },
  };
} else {
  module.exports = require(mod);
}
