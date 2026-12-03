import { collectionsRouteOf } from '@saffron/chain'
import { type Env, networkOf } from './env'
import { collectionsResponse } from './handlers'

export { CollectionIndex } from './collection-index'

export default {
  async fetch(request, env): Promise<Response> {
    const route = collectionsRouteOf(new URL(request.url).pathname)

    return collectionsResponse(request, env, route?.network === networkOf(env) ? route : null)
  },
} satisfies ExportedHandler<Env>
