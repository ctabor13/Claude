// Test fixture: a TikTok post page as served, with the post in the rehydration data
// (the key differs between the phone page, "webapp.reflow.video.detail", and the desktop one, "webapp.video-detail").
export function tiktokPage(scopeKey: string, item: object): string {
  const data = { __DEFAULT_SCOPE__: { 'webapp.app-context': { language: 'en' }, [scopeKey]: { statusCode: 0, itemInfo: { itemStruct: item } } } }
  return `<html><head><title>TikTok</title></head><body><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify(data)}</script></body></html>`
}
