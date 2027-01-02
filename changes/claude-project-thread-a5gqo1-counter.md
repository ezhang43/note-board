## Share links stay out of the visit counter (2027-01-02)

- Fixed: when someone opened a share link, the visit counter (GoatCounter) was also sent the end of the address, which holds the link's key. It now gets the page's name only, as the Privacy policy says.
- Opening About, Privacy or Terms from a share link's sign-in screen no longer passes the key along either.
- Visits and button uses are counted as before. Nothing changes in boards already saved, and existing share links keep working.
