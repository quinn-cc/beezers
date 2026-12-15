import { spawn } from 'node:child_process'

export const arg = (key: string, fallback = '') => {
  const i = process.argv.indexOf('--' + key)
  return i === -1 ? fallback : process.argv[i + 1]
}
export function integer(key: string, fallback: number, min = 0, max = 100000000) {
  const n = Number(arg(key, String(fallback)))
  if (!Number.isSafeInteger(n) || n < min || n > max) throw Error('Invalid --' + key)
  return n
}
export const workers = integer('workers', 4, 1, 24)
export const shard = integer('shard', -1, -1, workers - 1)

export async function parallel() {
  await Promise.all(
    Array.from(
      { length: workers },
      (_, i) =>
        new Promise<void>((ok, fail) => {
          const child = spawn(
            process.execPath,
            ['--import', 'tsx', ...process.argv.slice(1), '--shard', String(i)],
            { stdio: 'inherit' },
          )
          child.on('error', fail)
          child.on('exit', (code) =>
            code === 0 ? ok() : fail(Error('Worker ' + i + ' exited with ' + code)),
          )
        }),
    ),
  )
}
