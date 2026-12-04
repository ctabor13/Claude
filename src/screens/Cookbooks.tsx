export function Cookbooks() {
  return <div className="tab-scroll scroll-y screen-pad" data-tab-scroll="cookbooks"><h1 className="display">Cookbooks</h1></div>
}
export function CollectionScreen({ id }: { id: string }) {
  return <div className="screen-pad"><h1 className="display">{id}</h1></div>
}
