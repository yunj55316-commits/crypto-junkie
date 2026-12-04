// A token's logo is fixed in its constructor and cannot be changed afterwards, so a corrected
// image for an existing launch is served from here. Keyed by lowercase address.
//
// The portal (src/lib/launchpad.js) and the metadata routes (api/token, api/tokenlist) all read
// this list, so every surface publishes the same image for the same token.
export const CURATED_LOGOS = {
  '0x9a1bd58aa96a4d679d158b5d8e714f73c045c89d': 'https://ipfs.sintral.me/ipfs/QmcggfPZGzw7xMdWUMt86PAfmGE4CPqi82VngXC9rWiq3N',
  '0x36e3bc9ad06a798eea1b5b7f65f4197c6aed861f': 'https://ipfs.sintral.me/ipfs/QmcggfPZGzw7xMdWUMt86PAfmGE4CPqi82VngXC9rWiq3N',
};

/** The corrected logo for an address, or '' when the on-chain one should be used. */
export function curatedLogo(address) {
  return CURATED_LOGOS[String(address || '').toLowerCase()] || '';
}
