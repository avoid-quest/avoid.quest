export { normalizePlatformHostname, parseHttpUrl } from "./hostname.js";
export {
  cachePublicHostnameResolver,
  fetchPublicHttpUrlWithValidatedRedirects,
  isPublicHttpUrl,
  type PublicHostnameResolver,
  type PublicHttpRedirectFailure,
  type PublicHttpUrlFailure,
  type PublicHttpUrlValidationFailure,
  type PublicHttpUrlValidationResult,
  resolvePublicHostnameWithDoh,
  validatePublicHttpUrl,
  validatePublicHttpUrlParam,
  validateResolvedPublicHttpUrl,
} from "./public-http-url.js";
