## Very big boards move and drag more smoothly (2027-01-02)

- Moving or zooming a board no longer makes every card and checklist row check whether it changed. Dragging a card asks only the parts that show the drag, and finds the list or container under the pointer without searching the whole board.
- Measured on a test machine with made-up boards, in pictures a second (60 is fully smooth): moving a board of 1,000 cards went from about 44 to 60, and of 2,000 cards from about 26 to 60. Dragging a card went from about 27 to 44 at 1,000 cards, and from about 14 to 21 at 2,000. Boards of up to about 300 cards were already close to smooth.
- Boards inside boards were checked too (200 boards, and a chain 30 levels deep): they were not slow.
- Nothing looks or works differently, and boards are saved exactly as before.
