const app = require("./app");

const PORT = 4101;

app.listen(PORT, "127.0.0.1", () => {
  console.log(`Problem service running on port ${PORT}`);
});
