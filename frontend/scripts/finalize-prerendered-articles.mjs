import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dist = path.join(root, 'dist')
const builtIndexPath = path.join(dist, 'index.html')
const contentRoots = [dist]

if (!fs.existsSync(builtIndexPath)) {
  throw new Error('Production index.html is missing; cannot finalize prerendered articles')
}

if (!contentRoots.some((directory) => fs.existsSync(directory))) {
  console.log('No prerendered public pages to finalize')
  process.exit(0)
}

const articlesListingPath = path.join(dist, 'articles.html')
if (fs.existsSync(articlesListingPath)) {
  const listing = fs.readFileSync(articlesListingPath, 'utf8')
  const storyLinks = [...listing.matchAll(/href=["']https:\/\/www\.radartimes\.2bd\.net\/article\//g)].length +
    [...listing.matchAll(/href=["']\/article\//g)].length
  const hasCanonical = /<link rel=["']canonical["'] href=["']https:\/\/www\.radartimes\.2bd\.net\/articles["']/.test(listing)
  const hasHeading = /<h1[>\s]/i.test(listing)
  const hasUsefulText = listing.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, ' ').replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().length > 1800
  if (storyLinks < 3 || !hasCanonical || !hasHeading || !hasUsefulText) {
    throw new Error('Refusing to deploy /articles: prerendered listing failed SEO content checks (story links=' + storyLinks + ', canonical=' + hasCanonical + ', heading=' + hasHeading + ', useful text=' + hasUsefulText + ')')
  }
  console.log('SEO validation: /articles contains ' + storyLinks + ' story links, a canonical URL, a heading and substantial readable HTML')
}

const builtIndex = fs.readFileSync(builtIndexPath, 'utf8')
const moduleScript = builtIndex.match(/<script\b(?=[^>]*\btype=["']module["'])(?=[^>]*\bsrc=["']\/assets\/)[^>]*>\s*<\/script>/i)?.[0]

if (!moduleScript) {
  throw new Error('Could not find the compiled Vite module script in dist/index.html')
}

const assetLinks = [...builtIndex.matchAll(/<link\b(?=[^>]*\bhref=["']\/assets\/)[^>]*>/gi)]
  .map((match) => match[0])
  .join('\n    ')

if (!assetLinks) {
  throw new Error('Could not find compiled Vite asset links in dist/index.html')
}

function walk(directory) {
  if (!fs.existsSync(directory)) return []
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(directory, entry.name)
    return entry.isDirectory() ? walk(target) : entry.isFile() && entry.name === 'index.html' ? [target] : []
  })
}

const pages = [...walk(dist).filter((pagePath) => pagePath !== builtIndexPath), ...(fs.existsSync(path.join(dist, 'articles.html')) ? [path.join(dist, 'articles.html')] : [])]
let finalized = 0

for (const pagePath of pages) {
  let html = fs.readFileSync(pagePath, 'utf8')

  if (!/\bsrc=["']\/src\/main\.tsx["']/.test(html)) {
    if (/\bsrc=["']\/assets\//.test(html)) continue
    throw new Error('Unexpected script entry point in ' + path.relative(dist, pagePath))
  }

  html = html.replace(
    /<script\b(?=[^>]*\bsrc=["']\/src\/main\.tsx["'])[^>]*>\s*<\/script>/i,
    moduleScript,
  )
  html = html.replace('</head>', '    ' + assetLinks + '\n  </head>')

  const relativePage = path.relative(dist, pagePath).split(String.fromCharCode(92)).join('/')
  const isGeneratedListing = !relativePage.startsWith('article/')
  if (isGeneratedListing) {
    const plain = html.replace(/<[^>]*>/g, ' ').trim()
    const links = (html.split('href="/article/').length - 1) + (html.split('href="https://www.radartimes.2bd.net/article/').length - 1)
    const canonical = html.includes('rel="canonical"') && html.includes('href="https://www.radartimes.2bd.net/')
    const minimumLinks = relativePage.startsWith('user/') ? 1 : 3
    if (!html.includes('<h1') || !canonical || plain.length < 250 || links < minimumLinks) {
      throw new Error('Refusing to deploy thin prerendered public listing: ' + relativePage + ' (story links=' + links + ', readable characters=' + plain.length + ')')
    }
  }

  if (/\bsrc=["']\/src\/main\.tsx["']/.test(html)) {
    throw new Error('Development entry point remains in ' + path.relative(dist, pagePath))
  }

  fs.writeFileSync(pagePath, html)
  finalized += 1
}

console.log('SEO prerender: attached production Vite assets to ' + finalized + ' prerendered public pages')
