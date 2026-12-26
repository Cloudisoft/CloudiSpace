import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Person } from '@cloudios/shared';
import { api } from '../lib/apiClient';

export type Params = Record<string, string | number | null | undefined>;

export function toQuery(params: Params = {}): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
  const text = search.toString();
  return text ? `?${text}` : '';
}

/** Reads a business endpoint. Every business query shares the 'business'
 * key: one change often shows in several places (a payment moves a lead,
 * fills a chart and closes an invoice), so saving refreshes them all. */
export function useBusiness<T>(path: string, params?: Params, enabled = true) {
  return useQuery({ queryKey: ['business', path, params ?? {}], queryFn: () => api.get<T>(`${path}${toQuery(params)}`), enabled });
}

interface Save {
  method?: 'post' | 'patch' | 'put' | 'delete';
  path: string;
  body?: unknown;
}
export function useSave<T = unknown>() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ method = 'post', path, body }: Save) => (method === 'delete' ? api.delete<T>(path) : api[method]<T>(path, body ?? {})),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['business'] }),
  });
}

/** Names of colleagues, for "assigned to" and the like. */
export function usePeople() {
  const query = useBusiness<Person[]>('/business/people');
  const people = query.data ?? [];
  const nameOf = (id: string | null | undefined) => (id ? people.find((p) => p.id === id)?.full_name ?? 'Former member' : null);
  const choicesOf = (list: Person[]) => list.map((p) => ({ value: p.id, label: p.full_name }));
  return { people, nameOf, options: choicesOf(people), taskOptions: choicesOf(people.filter((p) => p.takes_tasks)) };
}
