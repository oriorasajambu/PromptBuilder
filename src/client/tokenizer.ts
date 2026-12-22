import { createTokenizer, type Tokenizer } from '../shared/clip/tokenizer';
import mergesUrl from '../shared/clip/merges.txt?url';

let loading: Promise<Tokenizer> | undefined;

/** Loads the CLIP word pieces (about 210 kB compressed) once. A failed load can be tried again. */
export function loadTokenizer(): Promise<Tokenizer> {
  loading ??= fetch(mergesUrl)
    .then((response) => {
      if (!response.ok) throw new Error(`Could not load the tokenizer: ${response.status}`);
      return response.text();
    })
    .then(createTokenizer)
    .catch((error: unknown) => {
      loading = undefined;
      throw error;
    });
  return loading;
}
