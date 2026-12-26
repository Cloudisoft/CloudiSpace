import type { FastifyRequest } from 'fastify';
import { createClient, type PostgrestError, type SupabaseClient } from '@supabase/supabase-js';
import WebSocket from 'ws';
import { getEnv } from '../env.js';
import { AppError, ConflictError, ForbiddenError, NotFoundError, UnauthorizedError, ValidationError } from './errors.js';

/**
 * Database access as the signed-in user: row level security (migrations 76
 * and 77) decides what they can read and write. The business modules and
 * Cloudi's tools use only this client, so neither can reach further than the
 * person who is asking.
 */
export function userDbForToken(token: string): SupabaseClient {
  const env = getEnv();
  return createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
    // See lib/supabase.ts for why the transport is passed in.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    realtime: { transport: WebSocket } as any,
  });
}

export function bearerToken(req: FastifyRequest): string {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) throw new UnauthorizedError();
  return header.slice('Bearer '.length).trim();
}

export function userDb(req: FastifyRequest): SupabaseClient {
  return userDbForToken(bearerToken(req));
}

/** Turns a database refusal into the message the person should see. */
export function dbError(error: PostgrestError): Error {
  switch (error.code) {
    case 'P0001': // raised by our own rules, written for people
      return new ValidationError(error.message);
    case '42501':
      return new ForbiddenError();
    case '23505':
      return new ConflictError('This already exists.');
    case '23503':
      return new ValidationError('A linked record does not exist, or is still in use.');
    case '23514':
    case '23502':
    case '22P02':
    case '22003':
    case '22007':
    case '22008':
      return new ValidationError('One of the values is not allowed.');
    case 'PGRST116':
      return new NotFoundError();
    case 'PGRST301':
    case 'PGRST303':
      return new UnauthorizedError('Your session has expired. Please sign in again.');
    default:
      return new AppError(500, 'DATABASE_ERROR', 'Something went wrong. Please try again.', { code: error.code });
  }
}

/** Awaits a query and returns its rows, or throws what the user should see. */
export async function rows<T>(query: PromiseLike<{ data: unknown; error: PostgrestError | null }>): Promise<T> {
  const { data, error } = await query;
  if (error) throw dbError(error);
  return data as T;
}
