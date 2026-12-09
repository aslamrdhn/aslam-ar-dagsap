import { handleApiRequest, type ApiEnv } from './src/edge/apiHandler';

export interface WorkerEnv extends ApiEnv {
  ASSETS?: {
    fetch(request: Request): Promise<Response>;
  };
}

/**
 * Cloudflare Worker Entry Point (`main = "worker.ts"` pada wrangler.toml)
 * - Rute `/api/*` diproses langsung oleh Edge API Handler (`run_worker_first = ["/api/*"]`)
 * - Rute frontend & aset statis dilayani oleh Cloudflare Workers Static Assets (`./dist`)
 */
export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      return handleApiRequest(request, env);
    }
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response('Not Found', { status: 404 });
  },
};
