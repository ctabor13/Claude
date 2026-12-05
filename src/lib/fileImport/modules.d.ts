// Types for the untyped entry points the file importer loads.

// The parts of mammoth's self-contained browser build that the Word importer uses.
declare module 'mammoth/mammoth.browser.min.js' {
  interface MammothImage {
    contentType: string
    readAsArrayBuffer(): Promise<ArrayBuffer>
  }
  interface ImageConverter {
    __mammothBrand: 'ImageConverter'
  }
  interface Mammoth {
    convertToHtml(
      input: { arrayBuffer: ArrayBuffer },
      options?: { convertImage?: ImageConverter; ignoreEmptyParagraphs?: boolean },
    ): Promise<{ value: string; messages: unknown[] }>
    images: { imgElement(f: (image: MammothImage) => Promise<{ src: string }>): ImageConverter }
  }
  const mammoth: Mammoth
  export default mammoth
}

// pdf.js's worker as a module (tests run it in-process through globalThis.pdfjsWorker).
declare module 'pdfjs-dist/legacy/build/pdf.worker.mjs' {
  export const WorkerMessageHandler: unknown
}
