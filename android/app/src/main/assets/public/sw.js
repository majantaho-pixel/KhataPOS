/**
 * Copyright 2018 Google Inc. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// If the loader is already loaded, just stop.
if (!self.define) {
  let registry = {};

  // Used for `eval` and `importScripts` where we can't get script URL by other means.
  // In both cases, it's safe to use a global var because those functions are synchronous.
  let nextDefineUri;

  const singleRequire = (uri, parentUri) => {
    uri = new URL(uri + ".js", parentUri).href;
    return registry[uri] || (
      
        new Promise(resolve => {
          if ("document" in self) {
            const script = document.createElement("script");
            script.src = uri;
            script.onload = resolve;
            document.head.appendChild(script);
          } else {
            nextDefineUri = uri;
            importScripts(uri);
            resolve();
          }
        })
      
      .then(() => {
        let promise = registry[uri];
        if (!promise) {
          throw new Error(`Module ${uri} didn’t register its module`);
        }
        return promise;
      })
    );
  };

  self.define = (depsNames, factory) => {
    const uri = nextDefineUri || ("document" in self ? document.currentScript.src : "") || location.href;
    if (registry[uri]) {
      // Module is already loading or loaded.
      return;
    }
    let exports = {};
    const require = depUri => singleRequire(depUri, uri);
    const specialDeps = {
      module: { uri },
      exports,
      require
    };
    registry[uri] = Promise.all(depsNames.map(
      depName => specialDeps[depName] || require(depName)
    )).then(deps => {
      factory(...deps);
      return exports;
    });
  };
}
define(['./workbox-e82df9a2'], (function (workbox) { 'use strict';

  self.skipWaiting();
  workbox.clientsClaim();
  /**
   * The precacheAndRoute() method efficiently caches and responds to
   * requests for URLs in the manifest.
   * See https://goo.gl/S9QRab
   */
  workbox.precacheAndRoute([{
    "url": "shared-ledger-preview.png",
    "revision": "44715ae0dba7e7bbcf6079a65c668ca6"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "82f36a4ef29a9d52350567c80d9e8273"
  }, {
    "url": "pwa-512x512.png",
    "revision": "9288ac6e8a6d0b3e8dd7a50bd1d2a053"
  }, {
    "url": "pwa-192x192.png",
    "revision": "926047adacf9ced872020e43596130b1"
  }, {
    "url": "index.html",
    "revision": "acdb796f69d6c89b2f6ec2b259e32f81"
  }, {
    "url": "icon.svg",
    "revision": "6dde0b933ea9fb36f6da3185de067fdf"
  }, {
    "url": "apple-touch-icon.png",
    "revision": "1cb37f3ccc2b307724abb5c51d05e402"
  }, {
    "url": "assets/workbox-window.prod.es5-Bd17z0YL.js",
    "revision": null
  }, {
    "url": "assets/purify.es-B_dfWLHp.js",
    "revision": null
  }, {
    "url": "assets/index.es-DW6n6hLu.js",
    "revision": null
  }, {
    "url": "assets/index-BQ3-FvCz.js",
    "revision": null
  }, {
    "url": "assets/index-B9uI3FAT.css",
    "revision": null
  }, {
    "url": "assets/html2canvas-C6_JbWN5.js",
    "revision": null
  }, {
    "url": "apple-touch-icon.png",
    "revision": "1cb37f3ccc2b307724abb5c51d05e402"
  }, {
    "url": "icon.svg",
    "revision": "6dde0b933ea9fb36f6da3185de067fdf"
  }, {
    "url": "pwa-192x192.png",
    "revision": "926047adacf9ced872020e43596130b1"
  }, {
    "url": "pwa-512x512.png",
    "revision": "9288ac6e8a6d0b3e8dd7a50bd1d2a053"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "82f36a4ef29a9d52350567c80d9e8273"
  }, {
    "url": "shared-ledger-preview.png",
    "revision": "44715ae0dba7e7bbcf6079a65c668ca6"
  }, {
    "url": "manifest.webmanifest",
    "revision": "770e1be87526d742c9b55429da96cf2b"
  }], {});
  workbox.cleanupOutdatedCaches();
  workbox.registerRoute(({
    request,
    url
  }) => request.mode === "navigate" && !url.pathname.startsWith("/__") && !url.pathname.startsWith("/shared-ledger") && !url.pathname.startsWith("/api"), new workbox.NetworkFirst({
    "cacheName": "pages-cache",
    "networkTimeoutSeconds": 4,
    plugins: [new workbox.CacheableResponsePlugin({
      statuses: [200]
    })]
  }), 'GET');
  workbox.registerRoute(/^https:\/\/fonts\.googleapis\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "google-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');
  workbox.registerRoute(/^https:\/\/fonts\.gstatic\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "gstatic-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');

}));
