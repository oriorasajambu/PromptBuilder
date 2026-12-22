import { MutationCache, QueryCache, QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useSyncExternalStore } from 'react';
import type { Content, ContentImage, Me } from '../../shared/api';
import { Catalog } from '../../shared/selection';
import { loadTokenizer } from '../tokenizer';
import { AsleepError } from './http';
import { api, isRefused } from './index';

// Whether the server was found asleep. Any request can find out, and the whole app shows it.
let asleep = false;
const listeners = new Set<() => void>();
export const useAsleep = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => asleep,
  );

function onError(error: unknown) {
  if (error instanceof AsleepError && !asleep) {
    asleep = true;
    for (const listener of listeners) listener();
  }
  if (isRefused(error, 'signed_out')) queryClient.setQueryData(['me'], null);
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError }),
  mutationCache: new MutationCache({ onError }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // An answer will not change by asking again. Only a lost connection is worth another try.
      retry: (count, error) => error.name === 'Error' && count < 1 && !(error instanceof AsleepError) && !('code' in error),
    },
  },
});

export const useMe = () => useQuery({ queryKey: ['me'], queryFn: () => api.me(), staleTime: 5 * 60_000 });
export const useAuthOptions = () => useQuery({ queryKey: ['auth-options'], queryFn: () => api.authOptions(), staleTime: Infinity });
export const useCharacters = () => useQuery({ queryKey: ['characters'], queryFn: () => api.characters() });
export const usePrompts = () => useQuery({ queryKey: ['prompts'], queryFn: () => api.prompts() });
export const usePrompt = (id: number | null) =>
  useQuery({ queryKey: ['prompt', id], queryFn: () => api.prompt(id!), enabled: id !== null });
export const useAdminUsers = () => useQuery({ queryKey: ['admin', 'users'], queryFn: () => api.admin.users() });
export const useAdminContent = () => useQuery({ queryKey: ['admin', 'content'], queryFn: () => api.admin.content() });
export const useAdminImages = () => useQuery({ queryKey: ['admin', 'images'], queryFn: () => api.admin.images() });
export const useTokenizer = () => useQuery({ queryKey: ['tokenizer'], queryFn: loadTokenizer, staleTime: Infinity, gcTime: Infinity });

export interface Library {
  catalog: Catalog;
  image(blockSlug: string): ContentImage | undefined;
}
function toLibrary(content: Content): Library {
  const primary = new Map(content.images.filter((i) => i.isPrimary && i.block).map((i) => [i.block, i]));
  return { catalog: new Catalog(content.blocks, content.groups), image: (slug) => primary.get(slug) };
}
export function useLibrary() {
  const { data, error, refetch } = useQuery({ queryKey: ['content'], queryFn: () => api.content() });
  return { library: useMemo(() => data && toLibrary(data), [data]), error, refetch };
}

/** Forgets everything that belongs to the previous person. */
export function useSwitchUser() {
  const client = useQueryClient();
  return (me: Me | null) => {
    client.removeQueries({ predicate: ({ queryKey: [name] }) => !['me', 'tokenizer', 'auth-options'].includes(String(name)) });
    client.setQueryData(['me'], me);
  };
}
