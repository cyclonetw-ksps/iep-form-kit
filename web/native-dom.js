// 瀏覽器版：直接用內建的 XML 解析器，不打包 @xmldom/xmldom。
export const DOMParser = globalThis.DOMParser;
export const XMLSerializer = globalThis.XMLSerializer;
