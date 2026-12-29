QR TRUST - run in VS Code

1. Unzip, then in VS Code: File > Open Folder > QR_TRUST_website
2. Install the "Live Server" extension (by Ritwick Dey).
3. Right-click index.html > Open with Live Server.

No Live Server? In the VS Code terminal run:   python -m http.server 5500
then open http://localhost:5500

Internet is needed (Bootstrap, icons and the QR reader load from public CDNs).
Registrations are saved only in your own browser, one shop per browser.
To start again: browser developer tools > Application > Local Storage > delete "qrtrust-db".
