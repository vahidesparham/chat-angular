# GTalk Angular chat

Keep the Angular 14 library, demo, lockfile and build tools independent from the other GTalk repositories.
Use Node 16.20.2 and npm 8.19.4 locally. See [README](README.md) and [package usage](projects/chat/README.md).
The demo consumes the public package entry point with fictional users and real local chat sessions via the sample host on 4201.
Keep all UI styles inside the component and preserve RTL, accessibility, light and dark modes.
Preserve [asset notices](projects/chat/NOTICE.md). Never include a private key, user token or the demo font in the library.
Clear session data when changing organizations. Server authorization remains authoritative.
Keep generated files and tools in the ignored workspace folders. Follow the user's preferences for verification and publication.
