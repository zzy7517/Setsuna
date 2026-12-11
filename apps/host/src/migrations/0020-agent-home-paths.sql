-- An agent's home on an SSH host is stored as that user's path. The rename
-- script only rewrote the home of the computer it ran on, so a new chat there
-- still starts in ~/.setsuna-remote, a directory the remote program no longer
-- uses. The longer name goes first, so it is not cut down to the shorter one.

UPDATE project
   SET path = replace(path, '.setsuna-remote', '.yuki-remote')
 WHERE path LIKE '%.setsuna-remote%';

UPDATE project
   SET path = replace(path, '.setsuna', '.yuki')
 WHERE path LIKE '%.setsuna%';

UPDATE session
   SET cwd = replace(cwd, '.setsuna-remote', '.yuki-remote')
 WHERE cwd LIKE '%.setsuna-remote%';

UPDATE session
   SET cwd = replace(cwd, '.setsuna', '.yuki')
 WHERE cwd LIKE '%.setsuna%';
