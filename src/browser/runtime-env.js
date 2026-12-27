const path = require('node:path');

function browserEnvironment({runtimeDir, arch, baseEnv, platform = process.platform}) {
  const triple = arch === 'arm64' ? 'aarch64-linux-gnu' : 'x86_64-linux-gnu';
  const paths = runtimeDir.startsWith('/') ? path.posix : path;
  const libraryRoot = paths.join(runtimeDir, 'lib');
  const privatePaths = [
    paths.join(libraryRoot, 'usr', 'lib', triple),
    paths.join(libraryRoot, 'lib', triple),
    paths.join(libraryRoot, 'usr', 'lib'),
    paths.join(libraryRoot, 'lib')
  ];
  const environment = {...baseEnv,
    LD_LIBRARY_PATH: [...privatePaths, baseEnv.LD_LIBRARY_PATH].filter(Boolean).join(':')};
  // Crashpad needs a writable home on Linux. Supervisor can pass HOME=/root to the unprivileged service.
  if (platform === 'linux') environment.HOME = runtimeDir;
  return environment;
}

module.exports = {browserEnvironment};
