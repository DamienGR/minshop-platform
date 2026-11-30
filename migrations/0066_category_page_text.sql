-- Migration 0066: a long text for a category's own page (ticket #282).
--
-- A category had one sentence, written for the tiles of a home page (ticket
-- #158) and shown under its title since ticket #216: too little for a page to
-- say its subject to a search engine. This is the page's text: Markdown, as
-- long as the merchant wants, rendered under the grid of `/categories/<slug>`
-- and nowhere else. NULL, as every existing row gets, leaves the page as it
-- was. The short description stays for the tiles and under the title.
ALTER TABLE categories ADD COLUMN page_text TEXT;
