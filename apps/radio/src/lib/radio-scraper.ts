import { extractStreamsFromHtml } from "@avoid.quest/sources";

import type { RadioMetadata, ScrapedOption } from "@/lib/platform-types";

const LARGE_FAVICON_SIZE = 64;
const SMALL_IMAGE_SIZE = 50;
const FIRST_PARAGRAPH_MIN_LENGTH = 20;
const FIRST_PARAGRAPH_MAX_LENGTH = 500;

export function parseRadioMetadataFromDocument(
  doc: Document,
  websiteUrl: string
): RadioMetadata {
  const metadata: RadioMetadata = {
    foundFields: [],
    missingFields: [],
    websiteUrl,
  };

  const nameOptions = extractNameOptions(doc);
  if (nameOptions.length > 0) {
    metadata.name = nameOptions;
    metadata.foundFields.push("name");
  } else {
    metadata.missingFields.push("name");
  }

  const streamOptions = extractStreamOptions(doc, websiteUrl);
  if (streamOptions.length > 0) {
    metadata.streamUrl = streamOptions;
    metadata.foundFields.push("streamUrl");
  } else {
    metadata.missingFields.push("streamUrl");
  }

  const logoOptions = extractLogoOptions(doc, websiteUrl);
  if (logoOptions.length > 0) {
    metadata.logoUrl = logoOptions;
    metadata.foundFields.push("logoUrl");
  } else {
    metadata.missingFields.push("logoUrl");
  }

  const descriptionOptions = extractDescriptionOptions(doc);
  if (descriptionOptions.length > 0) {
    metadata.description = descriptionOptions;
    metadata.foundFields.push("description");
  } else {
    metadata.missingFields.push("description");
  }

  return metadata;
}

function extractNameOptions(doc: Document): ScrapedOption[] {
  const options: ScrapedOption[] = [];

  // Open Graph title
  const ogTitle = doc
    .querySelector('meta[property="og:title"]')
    ?.getAttribute("content");
  if (ogTitle) {
    options.push({
      confidence: 0.9,
      label: `Open Graph: ${ogTitle}`,
      value: ogTitle,
    });
  }

  // Page title
  const title = doc.querySelector("title")?.textContent?.trim();
  if (title && title !== ogTitle) {
    options.push({
      confidence: 0.8,
      label: `Page Title: ${title}`,
      value: title,
    });
  }

  // H1 content
  const h1 = doc.querySelector("h1")?.textContent?.trim();
  if (h1 && h1 !== ogTitle && h1 !== title) {
    options.push({
      confidence: 0.7,
      label: `Heading: ${h1}`,
      value: h1,
    });
  }

  // JSON-LD name
  const jsonLdScripts = doc.querySelectorAll(
    'script[type="application/ld+json"]'
  );
  for (const script of jsonLdScripts) {
    try {
      const data = JSON.parse(script.textContent || "{}");
      if (data.name && typeof data.name === "string") {
        options.push({
          confidence: 0.8,
          label: `JSON-LD: ${data.name}`,
          value: data.name,
        });
      }
    } catch {
      // Ignore invalid JSON
    }
  }

  // Remove duplicates and sort by confidence
  return options
    .filter(
      (option, index, self) =>
        index === self.findIndex((o) => o.value === option.value)
    )
    .sort((a, b) => b.confidence - a.confidence);
}

function extractStreamOptions(doc: Document, baseUrl: string): ScrapedOption[] {
  const html = doc.documentElement?.outerHTML ?? "";
  const options: ScrapedOption[] = extractStreamsFromHtml(html, baseUrl).map(
    (stream) => {
      const baseLabel =
        stream.kind === "playlist"
          ? `Playlist (${stream.protocol.toUpperCase()})`
          : `Audio Stream (${stream.protocol.toUpperCase()})`;
      return {
        confidence: stream.kind === "stream" ? 0.9 : 0.8,
        label: stream.mimeType
          ? `${baseLabel} · ${stream.mimeType}`
          : baseLabel,
        value: stream.url,
      };
    }
  );

  return options
    .filter(
      (option, index, self) =>
        index === self.findIndex((o) => o.value === option.value)
    )
    .sort((a, b) => b.confidence - a.confidence);
}

function extractLogoOptions(doc: Document, baseUrl: string): ScrapedOption[] {
  const options: ScrapedOption[] = [];

  // Extract different types of logos with different priorities
  options.push(...extractExplicitLogos(doc, baseUrl));
  options.push(...extractHeaderLogos(doc, baseUrl));
  options.push(...extractMetaLogos(doc, baseUrl));
  options.push(...extractLargeFavicons(doc, baseUrl));
  options.push(...extractModernImageFormats(doc, baseUrl));

  return options
    .filter(
      (option, index, self) =>
        index === self.findIndex((o) => o.value === option.value)
    )
    .sort((a, b) => b.confidence - a.confidence);
}

function extractExplicitLogos(doc: Document, baseUrl: string): ScrapedOption[] {
  const options: ScrapedOption[] = [];

  // Look for images with logo-related attributes
  options.push(...extractLogosByAttributes(doc, baseUrl));

  // Look for images with logo-related filenames
  options.push(...extractLogosByFilename(doc, baseUrl));

  return options;
}

function extractLogosByAttributes(
  doc: Document,
  baseUrl: string
): ScrapedOption[] {
  const options: ScrapedOption[] = [];

  options.push(...extractImageLogos(doc, baseUrl));
  options.push(...extractSvgLogos(doc, baseUrl));
  options.push(...extractContainerLogos(doc, baseUrl));

  return options;
}

function extractImageLogos(doc: Document, baseUrl: string): ScrapedOption[] {
  const options: ScrapedOption[] = [];
  const imageSelectors = [
    'img[class*="logo"]',
    'img[id*="logo"]',
    'img[alt*="logo" i]',
    'img[alt*="brand" i]',
    'img[title*="logo" i]',
    'img[title*="brand" i]',
  ];

  for (const selector of imageSelectors) {
    const elements = doc.querySelectorAll(selector);
    for (const element of elements) {
      const src = element.getAttribute("src");
      if (src && !isFavicon(src)) {
        const alt = element.getAttribute("alt") || "";
        const className = element.getAttribute("class") || "";
        const label = alt || className || `Logo: ${selector}`;

        options.push({
          confidence: 0.95,
          label: `Logo: ${label}`,
          preview: resolveUrl(src, baseUrl),
          value: resolveUrl(src, baseUrl),
        });
      }
    }
  }

  return options;
}

function extractSvgLogos(doc: Document, baseUrl: string): ScrapedOption[] {
  const options: ScrapedOption[] = [];
  const svgSelectors = [
    'svg[class*="logo"]',
    'svg[id*="logo"]',
    'svg[aria-label*="logo" i]',
    'svg[aria-label*="brand" i]',
  ];

  for (const selector of svgSelectors) {
    const elements = doc.querySelectorAll(selector);
    for (const element of elements) {
      const src = element.getAttribute("src");
      if (src && !isFavicon(src)) {
        const alt = element.getAttribute("aria-label") || "";
        const className = element.getAttribute("class") || "";
        const label = alt || className || `Logo: ${selector}`;

        options.push({
          confidence: 0.95,
          label: `Logo: ${label}`,
          preview: resolveUrl(src, baseUrl),
          value: resolveUrl(src, baseUrl),
        });
      }
    }
  }

  return options;
}

function extractContainerLogos(
  doc: Document,
  baseUrl: string
): ScrapedOption[] {
  const options: ScrapedOption[] = [];
  const containerSelectors = [
    ".logo img",
    "#logo img",
    ".brand img",
    "#brand img",
    ".site-logo img",
    ".header-logo img",
    ".main-logo img",
    ".logo svg",
    "#logo svg",
    ".brand svg",
    "#brand svg",
    ".site-logo svg",
    ".header-logo svg",
    ".main-logo svg",
  ];

  for (const selector of containerSelectors) {
    const elements = doc.querySelectorAll(selector);
    for (const element of elements) {
      const src = element.getAttribute("src");
      if (src && !isFavicon(src)) {
        const alt =
          element.getAttribute("alt") ||
          element.getAttribute("aria-label") ||
          "";
        const className = element.getAttribute("class") || "";
        const label = alt || className || `Logo: ${selector}`;

        options.push({
          confidence: 0.95,
          label: `Logo: ${label}`,
          preview: resolveUrl(src, baseUrl),
          value: resolveUrl(src, baseUrl),
        });
      }
    }
  }

  return options;
}

function extractLogosByFilename(
  doc: Document,
  baseUrl: string
): ScrapedOption[] {
  const options: ScrapedOption[] = [];
  // Look for both img and svg elements
  const allImages = doc.querySelectorAll("img[src], svg[src]");

  for (const img of allImages) {
    const src = img.getAttribute("src");
    if (src && isLogoFilename(src) && !isFavicon(src)) {
      const alt =
        img.getAttribute("alt") || img.getAttribute("aria-label") || "";
      const filename = src.split("/").pop() || "";

      options.push({
        confidence: 0.9,
        label: `Logo: ${alt || filename}`,
        preview: resolveUrl(src, baseUrl),
        value: resolveUrl(src, baseUrl),
      });
    }
  }

  return options;
}

function extractHeaderLogos(doc: Document, baseUrl: string): ScrapedOption[] {
  const options: ScrapedOption[] = [];
  const headerSelectors = [
    "header img",
    ".header img",
    ".navbar img",
    ".nav img",
    ".navigation img",
    ".site-header img",
    ".main-header img",
    // Also look for SVGs in headers
    "header svg",
    ".header svg",
    ".navbar svg",
    ".nav svg",
    ".navigation svg",
    ".site-header svg",
    ".main-header svg",
  ];

  for (const selector of headerSelectors) {
    const headerElements = doc.querySelectorAll(selector);
    for (const headerElement of headerElements) {
      const src = headerElement.getAttribute("src");
      if (src && !isFavicon(src) && !isSmallImage(headerElement)) {
        const alt =
          headerElement.getAttribute("alt") ||
          headerElement.getAttribute("aria-label") ||
          "";
        const elementType = headerElement.tagName.toLowerCase();
        options.push({
          confidence: 0.8,
          label: `Header ${elementType.toUpperCase()}: ${alt || "Logo"}`,
          preview: resolveUrl(src, baseUrl),
          value: resolveUrl(src, baseUrl),
        });
      }
    }
  }

  return options;
}

function extractMetaLogos(doc: Document, baseUrl: string): ScrapedOption[] {
  const options: ScrapedOption[] = [];

  // Open Graph image
  const ogImage = doc
    .querySelector('meta[property="og:image"]')
    ?.getAttribute("content");
  if (ogImage && !isFavicon(ogImage)) {
    options.push({
      confidence: 0.7,
      label: "Open Graph Image",
      preview: resolveUrl(ogImage, baseUrl),
      value: resolveUrl(ogImage, baseUrl),
    });
  }

  // Apple touch icon
  const appleTouchIcon = doc
    .querySelector('link[rel="apple-touch-icon"]')
    ?.getAttribute("href");
  if (appleTouchIcon && !isFavicon(appleTouchIcon)) {
    options.push({
      confidence: 0.6,
      label: "Apple Touch Icon",
      preview: resolveUrl(appleTouchIcon, baseUrl),
      value: resolveUrl(appleTouchIcon, baseUrl),
    });
  }

  return options;
}

function extractLargeFavicons(doc: Document, baseUrl: string): ScrapedOption[] {
  const options: ScrapedOption[] = [];
  const favicons = doc.querySelectorAll('link[rel*="icon"]');

  for (const favicon of favicons) {
    const href = favicon.getAttribute("href");
    const sizes = favicon.getAttribute("sizes");
    if (href && !isFavicon(href) && isLargeFavicon(sizes)) {
      options.push({
        confidence: 0.5,
        label: `Large Favicon (${sizes})`,
        preview: resolveUrl(href, baseUrl),
        value: resolveUrl(href, baseUrl),
      });
    }
  }

  return options;
}

function extractModernImageFormats(
  doc: Document,
  baseUrl: string
): ScrapedOption[] {
  const options: ScrapedOption[] = [];

  options.push(...extractModernLinkImages(doc, baseUrl));
  options.push(...extractModernMetaImages(doc, baseUrl));

  return options;
}

function extractModernLinkImages(
  doc: Document,
  baseUrl: string
): ScrapedOption[] {
  const options: ScrapedOption[] = [];
  const modernImageSelectors = [
    'link[rel="icon"][type*="svg"]',
    'link[rel="icon"][type*="webp"]',
    'link[rel="icon"][type*="avif"]',
    'link[rel="icon"][type*="heic"]',
    'link[rel="apple-touch-icon"][type*="webp"]',
    'link[rel="apple-touch-icon"][type*="avif"]',
    'link[rel="apple-touch-icon"][type*="heic"]',
  ];

  for (const selector of modernImageSelectors) {
    const elements = doc.querySelectorAll(selector);
    for (const element of elements) {
      const href = element.getAttribute("href");
      const type = element.getAttribute("type") || "";
      const sizes = element.getAttribute("sizes") || "";

      if (href && !isFavicon(href)) {
        const format = getImageFormat(type);

        options.push({
          confidence: 0.7,
          label: `${format} Icon${sizes ? ` (${sizes})` : ""}`,
          preview: resolveUrl(href, baseUrl),
          value: resolveUrl(href, baseUrl),
        });
      }
    }
  }

  return options;
}

function extractModernMetaImages(
  doc: Document,
  baseUrl: string
): ScrapedOption[] {
  const options: ScrapedOption[] = [];
  const metaImageSelectors = [
    'meta[property="og:image"][content*=".svg"]',
    'meta[property="og:image"][content*=".webp"]',
    'meta[property="og:image"][content*=".avif"]',
    'meta[property="og:image"][content*=".heic"]',
  ];

  for (const selector of metaImageSelectors) {
    const elements = doc.querySelectorAll(selector);
    for (const element of elements) {
      const content = element.getAttribute("content");
      if (content && !isFavicon(content)) {
        const format = getImageFormatFromContent(content);

        options.push({
          confidence: 0.6,
          label: `Open Graph ${format} Image`,
          preview: resolveUrl(content, baseUrl),
          value: resolveUrl(content, baseUrl),
        });
      }
    }
  }

  return options;
}

function getImageFormat(type: string): string {
  if (type.includes("svg")) {
    return "SVG";
  }
  if (type.includes("webp")) {
    return "WebP";
  }
  if (type.includes("avif")) {
    return "AVIF";
  }
  if (type.includes("heic")) {
    return "HEIC";
  }
  return "Modern";
}

function getImageFormatFromContent(content: string): string {
  if (content.includes(".svg")) {
    return "SVG";
  }
  if (content.includes(".webp")) {
    return "WebP";
  }
  if (content.includes(".avif")) {
    return "AVIF";
  }
  if (content.includes(".heic")) {
    return "HEIC";
  }
  return "Modern";
}

// Helper functions for logo detection
const FAVICON_PATTERNS = [
  /favicon/i,
  /icon/i,
  /apple-touch-icon/i,
  /android-chrome/i,
  /manifest/i,
];

const SIZE_PATTERN = /(\d+)x(\d+)/;

const LOGO_FILENAME_PATTERNS = [
  /logo/i,
  /brand/i,
  /header/i,
  /site/i,
  /company/i,
  /corp/i,
  /identity/i,
  /mark/i,
  /symbol/i,
  /emblem/i,
  /badge/i,
  /crest/i,
  /seal/i,
  /stamp/i,
  /signature/i,
  /watermark/i,
];

function isFavicon(url: string): boolean {
  return FAVICON_PATTERNS.some((pattern) => pattern.test(url));
}

function isSmallImage(img: Element): boolean {
  const width = img.getAttribute("width");
  const height = img.getAttribute("height");
  if (width && height) {
    const w = Number.parseInt(width, 10);
    const h = Number.parseInt(height, 10);
    return w < SMALL_IMAGE_SIZE || h < SMALL_IMAGE_SIZE;
  }
  return false;
}

function isLargeFavicon(sizes: string | null): boolean {
  if (!sizes) {
    return false;
  }
  const sizeMatch = sizes.match(SIZE_PATTERN);
  if (sizeMatch) {
    const size = Math.max(
      Number.parseInt(sizeMatch[1] ?? "0", 10),
      Number.parseInt(sizeMatch[2] ?? "0", 10)
    );
    return size >= LARGE_FAVICON_SIZE; // Only include favicons 64px or larger
  }
  return false;
}

function isLogoFilename(url: string): boolean {
  const filename = url.split("/").pop()?.toLowerCase() || "";
  return LOGO_FILENAME_PATTERNS.some((pattern) => pattern.test(filename));
}

function extractDescriptionOptions(doc: Document): ScrapedOption[] {
  const options: ScrapedOption[] = [];

  // Open Graph description
  const ogDescription = doc
    .querySelector('meta[property="og:description"]')
    ?.getAttribute("content");
  if (ogDescription) {
    options.push({
      confidence: 0.9,
      label: "Open Graph Description",
      value: ogDescription,
    });
  }

  // Meta description
  const metaDescription = doc
    .querySelector('meta[name="description"]')
    ?.getAttribute("content");
  if (metaDescription && metaDescription !== ogDescription) {
    options.push({
      confidence: 0.8,
      label: "Meta Description",
      value: metaDescription,
    });
  }

  // JSON-LD description
  const jsonLdScripts = doc.querySelectorAll(
    'script[type="application/ld+json"]'
  );
  for (const script of jsonLdScripts) {
    try {
      const data = JSON.parse(script.textContent || "{}");
      if (data.description && typeof data.description === "string") {
        options.push({
          confidence: 0.8,
          label: "JSON-LD Description",
          value: data.description,
        });
      }
    } catch {
      // Ignore invalid JSON
    }
  }

  // First paragraph
  const firstParagraph = doc.querySelector("p")?.textContent?.trim();
  if (
    firstParagraph &&
    firstParagraph.length > FIRST_PARAGRAPH_MIN_LENGTH &&
    firstParagraph.length < FIRST_PARAGRAPH_MAX_LENGTH
  ) {
    options.push({
      confidence: 0.5,
      label: "First Paragraph",
      value: firstParagraph,
    });
  }

  return options
    .filter(
      (option, index, self) =>
        index === self.findIndex((o) => o.value === option.value)
    )
    .sort((a, b) => b.confidence - a.confidence);
}

function resolveUrl(url: string, baseUrl: string): string {
  try {
    return new URL(url, baseUrl).href;
  } catch {
    return url;
  }
}
