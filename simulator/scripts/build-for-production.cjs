// A normal npm run prod builds first. The deployment script already verified its staged build.
if (process.env.PIONEER_PREBUILT !== '1') {
    const { execFileSync } = require('node:child_process');
    execFileSync(process.execPath, [process.env.npm_execpath, 'run', 'build'], { stdio: 'inherit' });
}
