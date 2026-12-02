const fs = require('fs');

// Read and parse keys from en.ts
const enContent = fs.readFileSync('src/i18n/locales/en.ts', 'utf8');
const faContent = fs.readFileSync('src/i18n/locales/fa.ts', 'utf8');

// Extract keys using regex - match 'key': patterns
const keyRegex = /^(\s*)'([^']+)'\s*:/gm;

function extractKeys(content) {
  const keys = new Set();
  let match;
  while ((match = keyRegex.exec(content)) !== null) {
    keys.add(match[2]);
  }
  return keys;
}

const enKeys = extractKeys(enContent);
const faKeys = extractKeys(faContent);

console.log('English keys:', enKeys.size);
console.log('Persian keys:', faKeys.size);

// Missing in Persian (in English but not in Persian)
const missingInFa = [...enKeys].filter(k => !faKeys.has(k)).sort();
// Extra in Persian (in Persian but not in English)
const extraInFa = [...faKeys].filter(k => !enKeys.has(k)).sort();

console.log('\n=== Keys missing in Persian (exist in English only) ===');
if (missingInFa.length === 0) {
  console.log('None - all English keys exist in Persian');
} else {
  missingInFa.forEach(k => console.log('  - ' + k));
}

console.log('\n=== Keys extra in Persian (exist in Persian only) ===');
if (extraInFa.length === 0) {
  console.log('None - no extra keys in Persian');
} else {
  extraInFa.forEach(k => console.log('  + ' + k));
}

console.log('\n=== Summary ===');
console.log('Total English keys:', enKeys.size);
console.log('Total Persian keys:', faKeys.size);
console.log('Missing in Persian:', missingInFa.length);
console.log('Extra in Persian:', extraInFa.length);