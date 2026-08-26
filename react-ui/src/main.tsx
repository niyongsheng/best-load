import React from "react";
import ReactDOM from "react-dom/client";
import Root from "./Root";
import "antd/dist/reset.css";
import "@ant-design/v5-patch-for-react-19";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);
