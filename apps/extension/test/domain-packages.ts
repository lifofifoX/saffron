import { resolve } from 'node:path'

export const repositoryRoot = resolve(import.meta.dirname, '../../..')

// The packages that run in the service worker, a page, a Cloudflare Worker and Node alike.
export const domainPackages = ['core', 'chain', 'vault', 'miniscript', 'provider']
