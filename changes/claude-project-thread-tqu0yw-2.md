## A steadier search test (2027-01-02)

- Nothing changes in the app. One browser test of Search ("a match in the open board's own name doesn't move the board") failed about 1 time in 20, because it measured a board before it had finished centering itself after being opened. It now checks a board that was never left.
