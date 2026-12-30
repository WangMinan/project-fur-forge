import { runCommissionCleanup } from './commission-upload-cleanup-cli'

console.log(JSON.stringify(await runCommissionCleanup(process.argv.slice(2))))
