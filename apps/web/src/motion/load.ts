/**
 * The animation chunk. A dropped connection must not cost the page its motion for good, so it is asked for once more. Without it
 * everything still shows, only at once.
 */
type Features = typeof import("./features");
const ask = () => import("./features");
let coming: Promise<Features> | null = null;
export const loadFeatures = (): Promise<Features> =>
  (coming ??= ask()
    .catch(() => new Promise((r) => setTimeout(r, 1500)).then(ask))
    .catch((e) => {
      coming = null; // the next one who needs it may try again
      throw e;
    }));
/** Runs `use` with the features, or `without` if they can't be had: what was to be animated has to be there all the same. */
export const withFeatures = (use: (f: Features) => void, without: () => void) =>
  void loadFeatures().then(use, () => {
    console.warn("The animations couldn't be loaded. The page works without them.");
    without();
  });
