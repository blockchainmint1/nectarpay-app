# Member emails

HTML files for Admin → Member emails. Drop a file into that page, send yourself a test, then send to everyone.

- `platform-move-notice.html`: "NectarPay has moved to a new home". The page offers the file's `<title>` as the subject line.

What the page accepts:

- One `.html` file, up to 500 KB, with all styling inline or in a `<style>` block.
- No scripts, forms, embedded frames, `on…` attributes or `javascript:` links. The page refuses those.
- It warns (without blocking) about links outside nectar-pay.com and honest.money, links that are not https, and pictures loaded from the internet, which many mail apps hide.

The same file goes to every member, so it cannot contain anything personal. A plain-text version is made from it automatically. Replies go to noreply@nectar-pay.com and are not read, so point readers at the Help page instead.
