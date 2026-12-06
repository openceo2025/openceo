// Manual Windows accessibility trial fixture. No network, file, clipboard or shell actions.
using System;
using System.Windows.Forms;

public static class DesktopPoc {
  [STAThread]
  public static void Main() {
    var form = new Form { Text = "OpenCEO isolated desktop PoC", Width = 650, Height = 300 };
    var field = new TextBox { AccessibleName = "OpenCEO trial text", Text = "OpenCEO test initial", Left = 30, Top = 30, Width = 550 };
    var result = new Label { Text = "Not checked", AccessibleName = "OpenCEO trial result", Left = 30, Top = 150, Width = 550, Height = 35 };
    var check = new Button { Text = "Check trial text", AccessibleName = "Check trial text", Left = 30, Top = 85, Width = 220 };
    check.Click += (sender, args) => { result.Text = "Verified: " + field.Text; result.AccessibleName = result.Text; };
    var close = new Button { Text = "Close trial fixture", AccessibleName = "Close trial fixture", Left = 300, Top = 85, Width = 220 };
    close.Click += (sender, args) => form.Close();
    form.Controls.AddRange(new Control[] { field, check, close, result });
    Application.Run(form);
  }
}
