/** The app's version, from package.json at build time; `dev` where nothing defines it. */
export const APP_VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev'
