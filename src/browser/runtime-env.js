const path = require('node:path');

function browserEnvironment({runtimeDir, arch, baseEnv}) {
  const triple = arch === 'arm64' ? 'aarch64-linux-gnu' : 'x86_64-linux-gnu';
  const paths = runtimeDir.startsWith('/') ? path.posix : path;
  const libraryRoot = paths.join(runtimeDir, 'lib');
  const privatePaths = [
    paths.join(libraryRoot, 'usr', 'lib', triple),
    paths.join(libraryRoot, 'lib', triple),
    paths.join(libraryRoot, 'usr', 'lib'),
    paths.join(libraryRoot, 'lib')
  ];
  return {...baseEnv, LD_LIBRARY_PATH: [...privatePaths, baseEnv.LD_LIBRARY_PATH].filter(Boolean).join(':')};
}

module.exports = {browserEnvironment};
