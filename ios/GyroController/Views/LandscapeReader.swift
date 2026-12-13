import SwiftUI

struct LandscapeReader: UIViewControllerRepresentable {
    let onChange: (LandscapeSide) -> Void

    func makeUIViewController(context: Context) -> Observer {
        let controller = Observer()
        controller.onChange = onChange
        return controller
    }

    func updateUIViewController(_ uiViewController: Observer, context: Context) {
        uiViewController.onChange = onChange
    }

    final class Observer: UIViewController {
        var onChange: ((LandscapeSide) -> Void)?
        private var side: LandscapeSide?

        override func viewDidLayoutSubviews() {
            super.viewDidLayoutSubviews()
            refresh()
        }

        override func viewWillTransition(to size: CGSize, with coordinator: UIViewControllerTransitionCoordinator) {
            super.viewWillTransition(to: size, with: coordinator)
            coordinator.animate(alongsideTransition: nil) { [weak self] _ in self?.refresh() }
        }

        private func refresh() {
            let orientation = view.window?.windowScene?.interfaceOrientation
            guard orientation == .landscapeLeft || orientation == .landscapeRight else { return }
            let next: LandscapeSide = orientation == .landscapeLeft ? .bottomOnLeft : .bottomOnRight
            if next != side {
                side = next
                onChange?(next)
            }
        }
    }
}
