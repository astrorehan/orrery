// Run from web/ after a build, or pass several dist directories to compare.
// Only the files needed at entry count toward the first load. The browser
// test in site.mjs measures the other files each view actually requests.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

function sizes(directory) {
  const assets = join(directory, 'assets')
  const files = readdirSync(assets)
  const bytes = (file, raw) => {
    const data = readFileSync(file)
    return raw ? data.length : gzipSync(data).length
  }
  const sum = (pattern, raw = false) => files.filter(name => pattern.test(name))
    .reduce((n, name) => n + bytes(join(assets, name), raw), 0)
  const js = sum(/^index-.*\.js$/)
  const css = sum(/^index-.*\.css$/)
  const html = bytes(join(directory, 'index.html'))
  const font = sum(/\.woff2$/, true)
  assert(js && css && font, 'Check the entry and font names in ' + assets)
  return {
    'Entry JavaScript': js,
    'Entry CSS': css,
    'Entry JavaScript + CSS': js + css,
    'HTML': html,
    'Inter': font,
    'All four on entry': js + css + html + font,
    'All JavaScript files': sum(/\.js$/),
    'All CSS files': sum(/\.css$/),
    'All WebP and SVG assets': sum(/\.(webp|svg)$/, true),
    'Recorded runs module': sum(/^evidence-.*\.js$/),
  }
}

const directories = process.argv.slice(2)
if (!directories.length) directories.push('dist')
const results = directories.map(sizes)
console.log('| Bytes | ' + directories.join(' | ') + ' |')
console.log('|---|' + '---:|'.repeat(results.length))
for (const label of Object.keys(results[0])) {
  console.log('| ' + [label, ...results.map(row => row[label].toLocaleString('en-US'))].join(' | ') + ' |')
}
