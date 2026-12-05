# Browser example for trzsz

Simple webshell supports [trzsz](https://github.com/trzsz/trzsz). ( For security reasons, don't listen on public IP. )

Recommend to use [TrzszAddon](../addon/).

## Test Guidelines

- Start test server

  ```sh
  git clone https://github.com/trzsz/trzsz.js.git

  cd trzsz.js
  npm install
  npm run build

  cd examples/browser
  npm install
  npm start
  ```

- Open web browser

  ```
  http://localhost:8082
  ```

- Install trzsz server

  ```sh
  sudo python -m pip install trzsz
  ```

- Upload files

  ```sh
  trz
  ```

- Download files

  ```sh
  tsz file1 file2
  ```

## Troubleshooting on macOS

If starting the example fails with `Error: posix_spawnp failed` from `node-pty`, the `spawn-helper` binary may be missing its executable permission. From the `examples/browser` directory, run:

```sh
chmod +x node_modules/node-pty/prebuilds/darwin-*/spawn-helper
```

After fixing the permission, start or restart the example:

```sh
npm start
```
