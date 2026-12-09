import { handleApiRequest, type ApiEnv } from '../../src/edge/apiHandler';

export const onRequest = async (context: {
  request: Request;
  env: ApiEnv;
}): Promise<Response> => {
  return handleApiRequest(context.request, context.env);
};
